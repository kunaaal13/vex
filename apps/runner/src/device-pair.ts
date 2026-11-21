/**
 * `pair --device`: pairs this computer the way a TV app signs in. Vex shows a short code, the user
 * approves it in a browser, and this CLI collects a pairing token — so no token is pasted into a
 * terminal or passed on a command line.
 *
 * The flow is two endpoints: `POST /runner/device/start` mints the code, and `POST /runner/device/poll`
 * answers pending, approved, denied or expired. Both are bounded by a request timeout and by the
 * code's own expiry, and the approval page is checked to be this app's `/pair` before it is opened.
 */
import { spawnSync } from "node:child_process"
import { closeSync, openSync, readSync } from "node:fs"

import { errorMessage } from "@vex/core/utils/errors"
import { isInteger, isObject, isString } from "@vex/core/utils/guards"
import type { RunnerConfig } from "@vex/runner/config"
import { pairRunner } from "@vex/runner/pair"

/** How this computer approves the pairing: in a browser here, or with a link and code elsewhere. */
export type PairingMode = "browser" | "headless"

/** How long one request to Vex may take before this CLI gives up on it. */
const REQUEST_TIMEOUT_MS = 15_000

/** The page a device code is approved on. Nothing else is opened. */
const PAIR_PATH = "/pair"

/** The question `pair --device` asks when neither `--browser` nor `--headless` is given. */
const PROMPT = [
  "Pair this computer with Vex:",
  "  1) Open a browser to approve it",
  "  2) Headless: show a link and code to open elsewhere",
  "Choose 1 or 2 [1]: ",
].join("\n")

/** What each accepted answer means; the empty answer takes the default. */
const MODES: Record<string, PairingMode> = {
  "": "browser",
  "1": "browser",
  b: "browser",
  browser: "browser",
  "2": "headless",
  h: "headless",
  headless: "headless",
}

/** `POST /runner/device/start`'s answer, as this CLI uses it. */
export interface DeviceStart {
  /** The secret this CLI polls with. Never printed. */
  deviceCode: string
  /** The short code the user types on the approval page. */
  userCode: string
  /** The approval page, without the code. */
  verification: string
  /** The approval page with the code in it, when Vex sent one that is safe to open. */
  complete: string
  /** How long the code stays good, in seconds. */
  expiresIn: number
  /** How often to ask whether it was approved, in seconds. */
  interval: number
}

/** A body for one of the two device endpoints. */
type DeviceBody = { name: string } | { deviceCode: string }

/**
 * `pair --device`: how to approve, from `--browser`, `--headless`, or a question on the terminal.
 * Throws when both flags are given.
 */
export async function choosePairingMode(args: string[]): Promise<PairingMode> {
  const browser = args.includes("--browser")
  const headless = args.includes("--headless")

  if (browser && headless) throw new Error("Pass --browser or --headless, not both.")

  if (browser) return "browser"

  if (headless) return "headless"

  return ask()
}

/**
 * Pairs this computer through a device code and returns the saved pairing. The approval page is
 * opened here when the mode is `browser`; either way the link and code are printed, so a machine
 * without a browser is still pair-able.
 */
export async function pairWithDevice(input: {
  url: string
  name: string
  mode: PairingMode
}): Promise<RunnerConfig> {
  const origin = appOrigin(input.url)
  const start = await startDevice(origin, input.name)

  announce(start, input.mode)

  const pairToken = await waitForApproval(origin, start)

  return pairRunner({ url: origin, pairToken, name: input.name })
}

/** The app origin to pair with: HTTPS anywhere, plain HTTP only on this machine. */
function appOrigin(input: string): string {
  const url = toUrl(input, "Pass a valid Vex URL.")

  if (url.username || url.password) {
    throw new Error("Leave the user name and password out of --url.")
  }

  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"

  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Pass the HTTPS address of Vex, or http://localhost for a local one.")
  }

  return url.origin
}

/** `POST /runner/device/start`: mints the code this computer will be approved with. */
async function startDevice(origin: string, name: string): Promise<DeviceStart> {
  const response = await post(origin, "/runner/device/start", { name }, REQUEST_TIMEOUT_MS)

  if (!response.ok) throw await failure(response, "Vex would not start a device pairing")

  return parseStart(await response.json().catch(() => null), origin)
}

/**
 * The start answer, checked field by field. The two links must be this app's `/pair` page, and the
 * complete one is kept only when it carries the human code and not the device code.
 */
export function parseStart(body: unknown, origin: string): DeviceStart {
  if (!isObject(body)) throw new Error("Vex did not answer with a device code.")

  const { deviceCode, userCode, verificationUri, verificationUriComplete, expiresIn, interval } =
    body

  if (!isString(deviceCode) || !/^[A-Za-z0-9_-]{43}$/.test(deviceCode))
    throw new Error("Vex did not answer with a device code.")

  if (!isString(userCode) || !/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(userCode))
    throw new Error("Vex did not answer with a code to show.")

  if (!isString(verificationUri)) throw new Error("Vex did not answer with a page to approve on.")

  if (!isInteger(expiresIn) || expiresIn <= 0 || expiresIn > 900) {
    throw new Error("Vex did not say how long the code lasts.")
  }

  if (!isInteger(interval) || interval < 2 || interval > 30)
    throw new Error("Vex did not say how often to check.")

  const verification = approvalUrl(verificationUri, origin)

  if (verification.search || verification.hash) throw new Error("Vex sent an invalid pairing link.")

  const complete = new URL(verification)

  complete.searchParams.set("code", userCode)

  if (isString(verificationUriComplete) && verificationUriComplete !== complete.href) {
    throw new Error("Vex sent a different pairing code in the link.")
  }

  return {
    deviceCode,
    userCode,
    verification: verification.href,
    complete: complete.href,
    expiresIn,
    interval,
  }
}

/** A verification link, checked to be this app's `/pair` page and nothing else. */
export function approvalUrl(value: string, origin: string): URL {
  const url = toUrl(value, "Vex answered with a verification link that is not a URL.")

  if (url.origin !== origin || url.username || url.password) {
    throw new Error(`Vex answered with a verification link outside ${origin}.`)
  }

  if (url.pathname !== PAIR_PATH) {
    throw new Error(`Vex answered with a verification link that is not ${PAIR_PATH}.`)
  }

  return url
}

/** Prints the link and code, and opens the page when the mode asks for a browser. */
function announce(start: DeviceStart, mode: PairingMode): void {
  const opened = mode === "browser" && openBrowser(start.complete)

  if (opened) console.log(`Opened ${start.verification} in your browser.`)

  if (mode === "browser" && !opened) {
    console.log("Could not open a browser here. Open this link and enter the code:")
  }

  console.log(`  ${start.verification}`)
  console.log(`  Code: ${start.userCode}`)
  console.log("Waiting for approval…")
}

/** Polls until the code is approved, denied or expired, inside the code's own deadline. */
async function waitForApproval(origin: string, start: DeviceStart): Promise<string> {
  const deadline = Date.now() + start.expiresIn * 1000
  const intervalMs = start.interval * 1000

  for (;;) {
    const remaining = deadline - Date.now()

    if (remaining <= 0) throw expired()

    await Bun.sleep(Math.min(intervalMs, remaining))

    if (Date.now() >= deadline) throw expired()

    const pairToken = await poll(origin, start.deviceCode, deadline)

    if (pairToken !== null) return pairToken
  }
}

/** One `POST /runner/device/poll`: the pairing token when approved, null while it is pending. */
async function poll(origin: string, deviceCode: string, deadline: number): Promise<string | null> {
  const remaining = deadline - Date.now()
  const timeout = Math.max(1_000, Math.min(REQUEST_TIMEOUT_MS, remaining))

  let response: Response

  try {
    response = await post(origin, "/runner/device/poll", { deviceCode }, timeout)
  } catch (cause) {
    // A blip in the middle of a wait should not throw away a code the user is still approving.
    if (Date.now() < deadline) return null

    throw new Error(`Could not reach ${origin}: ${errorMessage(cause, "the request failed")}`, {
      cause,
    })
  }

  if (response.status === 202 || response.status >= 500) return null

  if (response.status === 403) {
    throw new Error("Pairing was denied in Vex. Run `pair --device` again for a new code.")
  }

  if (response.status === 410) throw expired()

  if (!response.ok) throw await failure(response, "Vex would not answer the pairing check")

  return parsePoll(await response.json().catch(() => null))
}

/** The approved answer's token. It is handed to `pairRunner` and never printed. */
function parsePoll(body: unknown): string {
  if (!isObject(body) || !isString(body.pairToken) || !body.pairToken) {
    throw new Error("Vex approved the pairing without a token. Run `pair --device` again.")
  }

  return body.pairToken
}

/** The error for a code that is no longer good. */
function expired(): Error {
  return new Error("That code expired. Run `pair --device` again for a new one.")
}

/** A POST to Vex: JSON in, no redirects followed, bounded by `timeoutMs`. */
async function post(
  origin: string,
  path: string,
  body: DeviceBody,
  timeoutMs: number,
): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  })
}

/** The error for a refused request, with Vex's own reason when it sent one. */
async function failure(response: Response, fallback: string): Promise<Error> {
  const body: unknown = await response.json().catch(() => null)
  const reason = isObject(body) && isString(body.error) ? body.error : null

  return new Error(reason?.slice(0, 200) ?? `${fallback} (HTTP ${response.status}).`)
}

/** Asks which way to approve, on the terminal even when stdin is a pipe; headless when there is none. */
async function ask(): Promise<PairingMode> {
  const fd = questionFd()

  if (fd === null) {
    console.error(
      "No terminal to ask on, so pairing without a browser. Pass --browser to open one.",
    )

    return "headless"
  }

  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      process.stderr.write(PROMPT)

      const answer = readLine(fd).trim().toLowerCase()
      const mode = Object.hasOwn(MODES, answer) ? MODES[answer] : undefined

      if (mode !== undefined) return mode

      process.stderr.write("Answer 1 or 2.\n")
    }
  } finally {
    if (fd !== 0) closeSync(fd)
  }

  throw new Error("Pass --browser or --headless.")
}

/**
 * The terminal to ask on. `/dev/tty` is the controlling terminal, so `curl … | bash` still gets a
 * prompt even though stdin is the script; Windows has no `/dev/tty`, so a TTY stdin is used there.
 */
function questionFd(): number | null {
  if (process.platform !== "win32") {
    try {
      return openSync("/dev/tty", "r")
    } catch {
      // No controlling terminal: fall back to stdin below.
    }
  }

  return process.stdin.isTTY ? 0 : null
}

/** One line from `fd`, without its newline. A byte at a time: the answer is a digit or a word. */
function readLine(fd: number): string {
  const byte = new Uint8Array(1)
  const chars: string[] = []
  let tooLong = false

  for (;;) {
    if (readSync(fd, byte, 0, 1, null) === 0) break

    const char = String.fromCharCode(byte[0] ?? 0)

    if (char === "\n") break

    if (chars.length >= 32) tooLong = true
    else if (char !== "\r") chars.push(char)
  }

  return tooLong ? "invalid" : chars.join("")
}

/** Opens `url` in the system browser without a shell; false when that was not possible. */
function openBrowser(url: string): boolean {
  const [command, ...args]: [string, ...string[]] = browserCommand(url)

  try {
    const result = spawnSync(command, args, { stdio: "ignore", timeout: 5_000 })

    return result.error === undefined && result.status === 0
  } catch {
    return false
  }
}

/** The platform's browser opener, as an argument array so no URL is ever parsed by a shell. */
function browserCommand(url: string): [string, ...string[]] {
  if (process.platform === "darwin") return ["open", url]

  // `start` is a cmd builtin, so rundll32 opens the URL without a shell in the way.
  if (process.platform === "win32") return ["rundll32.exe", "url.dll,FileProtocolHandler", url]

  return ["xdg-open", url]
}

/** A URL, or the error to show instead. */
function toUrl(value: string, message: string): URL {
  try {
    return new URL(value)
  } catch {
    throw new Error(message)
  }
}
