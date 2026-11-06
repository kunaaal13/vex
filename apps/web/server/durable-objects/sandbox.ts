import {
  type AcpBridge,
  type AcpModel,
  type AcpTurn,
  type AcpTurnResult,
  listAcpModels,
  runAcpTurn,
} from "@kriyabot/engines/acp-client"
import { type AcpCredentials, acpLaunch, GATEWAY_HOST } from "@kriyabot/engines/acp-profiles"
import {
  DEVICE_CODE_TTL_MS,
  type DeviceLogin,
  deviceLoginCommand,
  parseDeviceLogin,
} from "@kriyabot/engines/cli-login"
import type { EngineLoginStatus } from "@kriyabot/protocol/hub-socket"
import { DurableObject } from "cloudflare:workers"

/** Stop an idle container after this long; the next turn starts it again. */
const IDLE_TIMEOUT_MS = 10 * 60_000

export interface SandboxCheck {
  running: boolean
  codex: string
}

/** One CLI turn as the BotAgent asks for it. Credentials were opened by the hub for this turn only. */
export interface SandboxTurn extends AcpTurn {
  engineId: string
  credentials: AcpCredentials
}

export interface SandboxTurnResult extends AcpTurnResult {
  /** Login files the CLI rewrote during the turn (token refresh); the hub re-seals them. */
  refreshed: { path: string; content: string }[]
}

/** A device-code sign-in in progress, kept in storage: the CLI waits in the container meanwhile. */
interface PendingLogin {
  engineId: string
  prompt: DeviceLogin
}

const LOGIN_KEY = "pending-login"

/** Where a device-code sign-in writes its login, apart from the turns' state dir. */
const LOGIN_HOME = "/home/agent/.codex-login"

const decoder = new TextDecoder()
const encoder = new TextEncoder()

/**
 * One per user (instance name = userId): owns that user's container, where the vendor agent CLIs
 * run. Reached only over DO RPC from the user's UserHub and BotAgents, never from a browser.
 */
export class Sandbox extends DurableObject<Env> {
  /** The sign-in CLI, while this object has stayed in memory since starting it. */
  private loginProcess: ExecProcess | null = null
  private loginFailure: string | null = null

  /** The container, started if needed. The CLIs need the internet to reach their vendors. */
  private async container(): Promise<Container> {
    const container = this.ctx.container

    if (!container) throw new Error("This Worker has no container binding")

    if (!container.running) {
      const image = container.images.sandbox

      if (!image) {
        throw new Error("The sandbox image is not configured (wrangler containers.images.sandbox)")
      }

      // standard-1: enough for one CLI agent at a time. The DO decides size, not wrangler config.
      container.start({ image, enableInternet: true, instance: "standard-1" })

      // The CLIs reach Kriyabot's tool gateway at http://kriyabot.internal; send it to this Worker.
      await container.interceptOutboundHttp(`${GATEWAY_HOST}:80`, this.ctx.exports.default)
    }

    await container.setInactivityTimeout(IDLE_TIMEOUT_MS)

    return container
  }

  /** Runs a short command (optionally fed `stdin`) and returns its stdout. */
  private async run(cmd: string[], stdin?: string): Promise<string> {
    const container = await this.container()
    const process = await container.exec(cmd, {
      stdout: "pipe",
      stderr: "combined",
      ...(stdin === undefined ? {} : { stdin: "pipe" as const }),
    })

    if (stdin !== undefined && process.stdin) {
      const writer = process.stdin.getWriter()

      await writer.write(encoder.encode(stdin))
      await writer.close()
    }

    const { exitCode, stdout } = await process.output()
    const text = decoder.decode(stdout).trim()

    if (exitCode !== 0) {
      throw new Error(`${cmd[0] ?? "command"} exited ${exitCode}: ${text.slice(0, 300)}`)
    }

    return text
  }

  /** Writes a private file (mode 600), creating its directory. */
  private writeFile(path: string, content: string): Promise<string> {
    return this.run(
      ["sh", "-c", 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod 600 "$1"', "sh", path],
      content,
    )
  }

  /** Starts the container if needed and reports the installed engines. */
  async check(): Promise<SandboxCheck> {
    const codex = await this.run(["codex", "--version"])

    return { running: this.ctx.container?.running ?? false, codex }
  }

  /**
   * Starts the CLI's own device-code sign-in and returns its link and code. The CLI keeps waiting
   * in the container; `collectLogin` reports when the user finished. The pending sign-in is kept in
   * storage, so it survives this object being evicted while the user signs in.
   */
  async startLogin(engineId: string): Promise<DeviceLogin> {
    const pending = await this.pendingLogin()

    if (pending && pending.engineId === engineId && pending.prompt.expiresAt > Date.now()) {
      return pending.prompt
    }

    this.loginProcess?.kill()
    this.loginProcess = null
    this.loginFailure = null

    const container = await this.container()

    // Stay up while the user signs in; the normal idle timeout comes back with the next call.
    await container.setInactivityTimeout(DEVICE_CODE_TTL_MS + 60_000)
    await this.run(["sh", "-c", `rm -rf ${LOGIN_HOME} && mkdir -p ${LOGIN_HOME}`])

    const process = await container.exec(deviceLoginCommand(engineId), {
      cwd: "/workspace",
      env: { HOME: "/home/agent", PATH: "/usr/local/bin:/usr/bin:/bin", CODEX_HOME: LOGIN_HOME },
      stdout: "pipe",
      stderr: "combined",
    })

    if (!process.stdout) throw new Error("The sign-in process has no stdout")

    const reader = process.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let output = ""
    let prompt: DeviceLogin | null = null

    while (!prompt) {
      const { done, value } = await reader.read()

      if (done) throw new Error(`Sign-in did not start: ${output.trim().slice(-300)}`)

      output += value
      prompt = parseDeviceLogin(output, Date.now())
    }

    await this.ctx.storage.put(LOGIN_KEY, { engineId, prompt } satisfies PendingLogin)
    this.loginProcess = process

    // While this object stays in memory, a failed exit is reported right away. Success is read
    // from the login file, which also works after an eviction.
    void (async () => {
      while (!(await reader.read()).done) {
        // The CLI prints nothing we need after the code.
      }

      const exitCode = await process.exitCode

      if (this.loginProcess === process && exitCode !== 0) {
        this.loginFailure = "Sign-in was cancelled or the code expired"
      }
    })()

    return prompt
  }

  /**
   * Where the sign-in stands. Once the CLI has written its login, hands the file over exactly once
   * for the hub to seal, and deletes it from the container.
   */
  async collectLogin(): Promise<{ status: EngineLoginStatus; loginFile: string | null }> {
    const pending = await this.pendingLogin()

    if (!pending) return { status: { state: "none" }, loginFile: null }

    const loginFile = await this.run(["cat", `${LOGIN_HOME}/auth.json`]).catch(() => null)

    if (loginFile) {
      await this.run(["rm", "-rf", LOGIN_HOME])
      await this.endLogin()

      return { status: { state: "done" }, loginFile }
    }

    const failure =
      this.loginFailure ??
      (pending.prompt.expiresAt < Date.now() ? "The code expired; start again" : null)

    if (failure) {
      this.loginProcess?.kill()
      await this.endLogin()

      return { status: { state: "failed", error: failure }, loginFile: null }
    }

    return { status: { state: "pending" }, loginFile: null }
  }

  private async pendingLogin(): Promise<PendingLogin | null> {
    return (await this.ctx.storage.get<PendingLogin>(LOGIN_KEY)) ?? null
  }

  private async endLogin(): Promise<void> {
    this.loginProcess = null
    this.loginFailure = null
    await this.ctx.storage.delete(LOGIN_KEY)
  }

  /** The models a CLI offers for this login, asked of the CLI itself (one throwaway session). */
  async listModels(engineId: string, credentials: AcpCredentials): Promise<AcpModel[]> {
    // Its own state dir: a turn may be running Codex at the same time.
    const launch = acpLaunch(engineId, credentials, "/home/agent/.codex-models")
    const container = await this.container()
    const cwd = "/workspace"

    for (const file of launch.files) await this.writeFile(file.path, file.content)

    const process = await container.exec(launch.cmd, {
      cwd,
      env: launch.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    })

    if (!process.stdin || !process.stdout) throw new Error("The engine process has no stdio")

    try {
      return await listAcpModels({ stdin: process.stdin, stdout: process.stdout }, cwd)
    } finally {
      process.kill()
    }
  }

  /** Runs one turn of a CLI agent over ACP, reporting events and permission asks to `bridge`. */
  async runAcpTurn(turn: SandboxTurn, bridge: AcpBridge): Promise<SandboxTurnResult> {
    const launch = acpLaunch(turn.engineId, turn.credentials)
    const container = await this.container()

    await this.run(["mkdir", "-p", turn.cwd])

    for (const file of launch.files) await this.writeFile(file.path, file.content)

    // The launch sets PATH and HOME itself and only the credential variables it chose.
    const process = await container.exec(launch.cmd, {
      cwd: turn.cwd,
      env: launch.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    })

    if (!process.stdin || !process.stdout) throw new Error("The engine process has no stdio")

    // Keep the CLI's last stderr lines: they explain failures that reach us as bare JSON-RPC errors.
    let stderrTail = ""

    void process.stderr?.pipeThrough(new TextDecoderStream()).pipeTo(
      new WritableStream({
        write(chunk) {
          stderrTail = (stderrTail + chunk).slice(-2000)
        },
      }),
    )

    try {
      const result = await runAcpTurn(
        { stdin: process.stdin, stdout: process.stdout },
        turn,
        bridge,
      ).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error)
        const detail = stderrTail.trim().split("\n").slice(-3).join(" ").slice(0, 600)

        throw new Error(detail ? `${reason} (${turn.engineId}: ${detail})` : reason)
      })
      const refreshed: SandboxTurnResult["refreshed"] = []

      for (const file of launch.files.filter((entry) => entry.login)) {
        const content = await this.run(["cat", file.path]).catch(() => file.content)

        if (content.trim() !== file.content.trim()) refreshed.push({ path: file.path, content })
      }

      return { ...result, refreshed }
    } finally {
      process.kill()
    }
  }
}
