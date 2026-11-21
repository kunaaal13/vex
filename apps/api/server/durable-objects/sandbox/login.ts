import {
  LOGIN_TTL_MS,
  type LoginPrompt,
  loginFlow,
  parseLoginPrompt,
} from "@vex/core/engines/cli-login"
import type { EngineLoginStatus } from "@vex/core/engines/login-schema"

import type { SandboxContainer } from "./container"

/** A device-code sign-in in progress, kept in storage: the CLI waits in the container meanwhile. */
interface PendingLogin {
  engineId: string
  prompt: LoginPrompt
}

const LOGIN_KEY = "pending-login"
const MAX_PROMPT_CHARS = 32_768
const PROMPT_TIMEOUT_MS = 30_000

/** Where a device-code sign-in writes its login, apart from the turns' state dir. */
const LOGIN_HOME = "/home/agent/.cli-login"

const encoder = new TextEncoder()

interface LoginContainer extends Pick<SandboxContainer, "run"> {
  container(): Promise<Pick<Container, "exec" | "setInactivityTimeout">>
}

interface LoginStorage {
  get(key: string): Promise<PendingLogin | undefined>
  put(key: string, value: PendingLogin): Promise<void>
  delete(key: string): Promise<boolean>
}

/** Owns a vendor sign-in process and its persisted recovery state through collection or expiry. */
export class SandboxLogin {
  /** The sign-in CLI, while this object has stayed in memory since starting it. */
  private loginProcess: ExecProcess | null = null
  private loginFailure: string | null = null
  private startingLogin: { engineId: string; prompt: Promise<LoginPrompt> } | null = null

  constructor(
    private readonly container: LoginContainer,
    private readonly storage: LoginStorage,
    private readonly promptTimeoutMs = PROMPT_TIMEOUT_MS,
  ) {}

  /**
   * Starts the CLI's own sign-in and returns what the user needs: a link plus a code to type there
   * (Codex), or a link whose resulting code comes back through `submitLoginCode` (Claude). The CLI
   * keeps waiting in the container. The pending sign-in is kept in storage, so a device-code
   * sign-in survives this object being evicted.
   */
  async startLogin(engineId: string): Promise<LoginPrompt> {
    const starting = this.startingLogin

    if (starting) {
      if (starting.engineId === engineId) return starting.prompt

      throw new Error("Another sign-in is already starting.")
    }

    const prompt = this.launchLogin(engineId)

    this.startingLogin = { engineId, prompt }

    try {
      return await prompt
    } finally {
      this.startingLogin = null
    }
  }

  private async launchLogin(engineId: string): Promise<LoginPrompt> {
    const pending = await this.pendingLogin()
    const live = pending?.prompt.kind === "device" || this.loginProcess !== null

    if (pending?.engineId === engineId && pending.prompt.expiresAt > Date.now() && live) {
      return pending.prompt
    }

    this.loginProcess?.kill()
    await this.endLogin()

    const flow = loginFlow(engineId)
    const container = await this.container.container()

    // Stay up while the user signs in; the normal idle timeout comes back with the next call.
    await container.setInactivityTimeout(LOGIN_TTL_MS + 60_000)
    await this.container.run(["sh", "-c", `rm -rf ${LOGIN_HOME} && mkdir -p ${LOGIN_HOME}`])

    const process = await container.exec(flow.cmd, {
      cwd: "/workspace",
      env: { HOME: "/home/agent", PATH: "/usr/local/bin:/usr/bin:/bin", ...flow.env(LOGIN_HOME) },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "combined",
    })

    if (!process.stdout) {
      process.kill()

      throw new Error("The sign-in process has no stdout")
    }

    const reader = process.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let prompt: LoginPrompt

    try {
      prompt = await this.waitForPrompt(flow.kind, reader)
      await this.storage.put(LOGIN_KEY, { engineId, prompt } satisfies PendingLogin)
    } catch {
      process.kill()
      reader.releaseLock()

      throw new Error("Sign-in did not start. Try again.")
    }

    this.loginProcess = process

    // Drain output so the CLI can finish, without retaining or exposing its diagnostics.
    void this.watchLogin(process, reader)

    return prompt
  }

  /**
   * Types the code the vendor's page showed into the waiting CLI (paste-back sign-in), waits for
   * the CLI to finish, and hands over the login it printed. The sandbox keeps no copy.
   */
  async submitLoginCode(
    code: string,
  ): Promise<{ status: EngineLoginStatus; loginFile: string | null }> {
    const pending = await this.pendingLogin()
    const process = this.loginProcess

    if (pending?.prompt.kind !== "paste" || !process?.stdin) {
      return {
        status: { state: "failed", error: "This sign-in has expired; start again" },
        loginFile: null,
      }
    }

    const writer = process.stdin.getWriter()

    await writer.write(encoder.encode(`${code.trim()}\n`))
    writer.releaseLock()

    const exited = await Promise.race([
      process.exitCode.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 60_000)),
    ])

    const flow = loginFlow(pending.engineId)
    const loginFile = await this.container
      .run(["cat", `${LOGIN_HOME}/${flow.loginFile}`])
      .catch(() => null)

    process.kill()
    await this.container.run(["rm", "-rf", LOGIN_HOME]).catch(() => undefined)
    await this.endLogin()

    if (loginFile) return { status: { state: "done" }, loginFile }

    return {
      status: {
        state: "failed",
        error: exited
          ? "Claude did not accept that code. Start again and paste the newest code."
          : "Claude did not answer in time. Start again.",
      },
      loginFile: null,
    }
  }

  /**
   * Where the sign-in stands. Once a device sign-in's CLI has written its login, hands the file over
   * exactly once for the hub to seal, and deletes it from the container.
   */
  async collectLogin(): Promise<{ status: EngineLoginStatus; loginFile: string | null }> {
    const pending = await this.pendingLogin()

    if (!pending) return { status: { state: "none" }, loginFile: null }

    if (pending.prompt.kind === "device") {
      const file = loginFlow(pending.engineId).loginFile
      const loginFile = await this.container.run(["cat", `${LOGIN_HOME}/${file}`]).catch(() => null)

      if (loginFile) {
        await this.container.run(["rm", "-rf", LOGIN_HOME])
        await this.endLogin()

        return { status: { state: "done" }, loginFile }
      }
    } else if (!this.loginProcess) {
      // A paste-back sign-in needs its CLI process, which went with an eviction.
      await this.endLogin()

      return {
        status: { state: "failed", error: "The sign-in was interrupted; start again" },
        loginFile: null,
      }
    }

    const failure =
      this.loginFailure ??
      (pending.prompt.expiresAt < Date.now() ? "The sign-in expired; start again" : null)

    if (failure) {
      this.loginProcess?.kill()
      await this.endLogin()

      return { status: { state: "failed", error: failure }, loginFile: null }
    }

    return { status: { state: "pending" }, loginFile: null }
  }

  private async waitForPrompt(
    kind: LoginPrompt["kind"],
    reader: ReadableStreamDefaultReader<string>,
  ): Promise<LoginPrompt> {
    let timeout: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error("The sign-in prompt timed out")),
        this.promptTimeoutMs,
      )
    })
    let output = ""

    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), deadline])

        if (done || output.length + value.length > MAX_PROMPT_CHARS) {
          throw new Error("The sign-in prompt was not available")
        }

        output += value

        const prompt = parseLoginPrompt(kind, output, Date.now())

        if (prompt) return prompt
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  private async watchLogin(process: ExecProcess, reader: ReadableStreamDefaultReader<string>) {
    try {
      while (!(await reader.read()).done) {
        // The login result is read from its file, not stdout.
      }

      const exitCode = await process.exitCode

      if (this.loginProcess === process && exitCode !== 0) {
        this.loginFailure = "Sign-in was cancelled or the code expired"
      }
    } catch {
      if (this.loginProcess === process) this.loginFailure = "Sign-in was interrupted. Try again."
    } finally {
      reader.releaseLock()
    }
  }

  private async pendingLogin(): Promise<PendingLogin | null> {
    return (await this.storage.get(LOGIN_KEY)) ?? null
  }

  private async endLogin(): Promise<void> {
    this.loginProcess = null
    this.loginFailure = null
    await this.storage.delete(LOGIN_KEY)
  }
}
