import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

const COMMAND_TIMEOUT_MS = 20_000
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

const Reply = z.object({
  id: z.number(),
  result: z.json().optional(),
  error: z.object({ message: z.string() }).optional(),
})

interface Pending {
  resolve: (value: z.infer<typeof Reply>["result"]) => void
  reject: (error: Error) => void
}

function browserPath(): string {
  const configured = process.env["PERF_CHROME"]

  if (configured) return configured

  const installed = Bun.which("chromium") ?? Bun.which("google-chrome")

  if (installed) return installed

  if (existsSync(MAC_CHROME)) return MAC_CHROME

  throw new Error("Set PERF_CHROME to a local Chrome or Chromium executable.")
}

const Evaluation = z.object({
  result: z.object({ value: z.json().optional() }).optional(),
  exceptionDetails: z.object({ text: z.string() }).optional(),
})

/** Runs a disposable Chromium instance with DevTools on private process pipes. */
export async function withChrome<T>(run: (page: ChromePage) => Promise<T>): Promise<T> {
  const executable = browserPath()
  const profile = await mkdtemp(join(tmpdir(), "vex-perf-chrome-"))
  const child = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "--disable-background-networking",
      // A cached earlier page would share the isolate and count toward the measured JS heap.
      "--disable-features=BackForwardCache",
      "--no-first-run",
      "--no-default-browser-check",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  )
  const [, , , input, output] = child.stdio
  const pending = new Map<number, Pending>()
  let closed = false
  let counter = 0
  let buffer = ""

  function fail(error: Error) {
    closed = true

    for (const callback of pending.values()) callback.reject(error)

    pending.clear()
  }

  child.on("error", fail)
  const finished = new Promise<void>((resolve) => {
    child.once("close", () => {
      fail(new Error("Chromium exited during the benchmark."))
      resolve()
    })
  })

  try {
    if (!input || !output || !("write" in input) || !("setEncoding" in output))
      throw new Error("Chromium did not open its DevTools pipes.")

    input.on("error", fail)
    output.on("error", fail)
    output.setEncoding("utf8")
    output.on("data", (chunk: string) => {
      buffer += chunk
      let end = buffer.indexOf("\0")

      while (end >= 0) {
        const message = Reply.safeParse(JSON.parse(buffer.slice(0, end)))

        buffer = buffer.slice(end + 1)
        end = buffer.indexOf("\0")

        if (!message.success) continue

        const { id, result, error } = message.data
        const callback = pending.get(id)

        if (!callback) continue

        pending.delete(id)

        if (error) callback.reject(new Error(error.message))
        else callback.resolve(result)
      }
    })

    const send = (method: string, params: z.infer<ReturnType<typeof z.json>>, sessionId?: string) =>
      new Promise<z.infer<typeof Reply>["result"]>((resolve, reject) => {
        if (closed) {
          reject(new Error(`Chromium closed before ${method}.`))

          return
        }

        const id = ++counter
        const timeout = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`Chromium did not answer ${method}.`))
        }, COMMAND_TIMEOUT_MS)

        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timeout)
            resolve(value)
          },
          reject: (error) => {
            clearTimeout(timeout)
            reject(error)
          },
        })
        input.write(JSON.stringify({ id, method, params, sessionId }) + "\0")
      })

    const { targetId } = z
      .object({ targetId: z.string() })
      .parse(await send("Target.createTarget", { url: "about:blank" }))
    const { sessionId } = z
      .object({ sessionId: z.string() })
      .parse(await send("Target.attachToTarget", { targetId, flatten: true }))
    const pageSend: ChromePage["send"] = (method, params = {}) => send(method, params, sessionId)

    await pageSend("Page.enable")
    await pageSend("Network.enable")
    await pageSend("Network.setCacheDisabled", { cacheDisabled: true })
    await pageSend("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })

    return await run({
      send: pageSend,
      async evaluate(expression, schema) {
        const evaluation = Evaluation.parse(
          await pageSend("Runtime.evaluate", {
            expression,
            awaitPromise: true,
            returnByValue: true,
          }),
        )

        if (evaluation.exceptionDetails)
          throw new Error(`Page evaluation failed: ${evaluation.exceptionDetails.text}`)

        return schema.parse(evaluation.result?.value)
      },
    })
  } finally {
    child.kill()
    const force = setTimeout(() => child.kill("SIGKILL"), 2000)

    try {
      await finished
    } finally {
      clearTimeout(force)
      await rm(profile, { recursive: true, force: true })
    }
  }
}

/** Page commands and checked return values from the disposable browser. */
export interface ChromePage {
  send: (
    method: string,
    params?: z.infer<ReturnType<typeof z.json>>,
  ) => Promise<z.infer<typeof Reply>["result"]>
  evaluate: <T>(expression: string, schema: z.ZodType<T>) => Promise<T>
}
