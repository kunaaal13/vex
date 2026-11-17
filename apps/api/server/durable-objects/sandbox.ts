import { type AcpCredentials, acpLaunch, GATEWAY_HOST } from "@vex/core/engines/acp-profiles"
import { engineById } from "@vex/core/engines/catalog"
import {
  LOGIN_TTL_MS,
  type LoginPrompt,
  loginFlow,
  parseLoginPrompt,
} from "@vex/core/engines/cli-login"
import { type DeliveryLog, rememberDelivery } from "@vex/core/engines/delivery"
import { CheckpointRef, type RestoreResult } from "@vex/core/protocol/engine-event"
import type { EngineLoginStatus } from "@vex/core/protocol/hub-socket"
import { errorMessage } from "@vex/core/shared/errors"
import { isUndefined } from "@vex/core/shared/guards"
import { isSafeSkillPath } from "@vex/core/skills/skill-bundle"
import {
  type AcpBridge,
  type AcpModel,
  type AcpTurn,
  type AcpTurnResult,
  listAcpModels,
  runAcpTurn,
  type SteerOutcome,
  TurnSteer,
} from "@vex/engines/acp-client"
import { turnLaunchEnv } from "@vex/engines/acp-client"
import {
  beginCheckpoint,
  type CheckpointPlace,
  finishCheckpoint,
  restoreCheckpoint,
} from "@vex/engines/checkpoints"
import { getAgentByName } from "agents"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

/** A watch command is stopped after this long. */
const COMMAND_TIMEOUT_MS = 60_000

/** How much of a watch command's output is kept. */
const COMMAND_OUTPUT_MAX = 50_000

/** Stop an idle container after this long; the next turn starts it again. */
const IDLE_TIMEOUT_MS = 10 * 60_000

export interface SandboxCheck {
  running: boolean
  codex: string
  claude: string
}

/** One CLI turn as the BotAgent asks for it. Credentials were opened by the hub for this turn only. */
export interface SandboxTurn extends AcpTurn {
  engineId: string
  /** Names the turn for `stopTurn`. */
  stopKey: string
  credentials: AcpCredentials
  /** The bot's skills as `SKILL.md` files, written where the CLI loads skills from. */
  skills: { name: string; markdown: string; files: { path: string; content: string }[] }[]
  /** Attached files: each R2 key is copied to `path` (`attachments/<seq>/<name>`, under `cwd`). */
  files?: { key: string; path: string }[]
}

export type SandboxTurnResult = AcpTurnResult

/** A device-code sign-in in progress, kept in storage: the CLI waits in the container meanwhile. */
interface PendingLogin {
  engineId: string
  prompt: LoginPrompt
}

const LOGIN_KEY = "pending-login"

/** The latest CLI deliveries whose prompt this sandbox sent (`DeliveryLog`). */
const DELIVERIES_KEY = "prompted-deliveries"

/** Where a device-code sign-in writes its login, apart from the turns' state dir. */
const LOGIN_HOME = "/home/agent/.cli-login"

const decoder = new TextDecoder()
const encoder = new TextEncoder()

/** `restoreFiles`: put one bot's folder back to a checkpoint. */
const RestoreFilesInput = z.object({ botId: z.int().positive(), ref: CheckpointRef })

type RestoreFilesInput = z.infer<typeof RestoreFilesInput>

/**
 * Where a bot folder's checkpoints live: beside the bot folders, not in one, so a bot never sees
 * or commits them.
 */
function checkpointPlace(cwd: string): CheckpointPlace {
  return { gitDir: `/workspace/.checkpoints/${cwd.split("/").at(-1) ?? "bot"}.git`, workTree: cwd }
}

/**
 * One per user (instance name = userId): owns that user's container, where the vendor agent CLIs
 * run. Reached only over DO RPC from the user's UserHub and BotAgents, never from a browser.
 */
export class Sandbox extends DurableObject<Env> {
  /** Running turns, by their `stopKey`, so the bot can stop one. */
  private readonly stops = new Map<string, AbortController>()
  /** Running turns' steering handles, by `stopKey`. */
  private readonly steers = new Map<string, TurnSteer>()
  /** The sign-in CLI, while this object has stayed in memory since starting it. */
  private loginProcess: ExecProcess | null = null
  private loginFailure: string | null = null
  /** Everything the sign-in CLI has printed, in memory only. */
  private loginOutput = ""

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

      // The CLIs reach Vex's tool gateway at http://kriyabot.internal; send it to this Worker.
      await container.interceptOutboundHttp(`${GATEWAY_HOST}:80`, this.ctx.exports.default)
    }

    await container.setInactivityTimeout(IDLE_TIMEOUT_MS)

    return container
  }

  /** Runs a short command (optionally fed `stdin`) and returns its stdout. */
  private async run(cmd: string[], stdin?: string): Promise<string> {
    const container = await this.container()

    const options: ContainerExecOptions = { stdout: "pipe", stderr: "combined" }

    if (!isUndefined(stdin)) options.stdin = "pipe"

    const process = await container.exec(cmd, options)

    if (!isUndefined(stdin) && process.stdin) {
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

  /** Whether a file is in the container already (an earlier turn wrote it). */
  private async exists(path: string): Promise<boolean> {
    return this.run(["test", "-f", path]).then(
      () => true,
      () => false,
    )
  }

  /**
   * Copies an R2 object into the container at `path`, streaming it through `cat`. The path is
   * built by `workspaceFiles` and passed as an argument, never through the shell.
   */
  private async copyBlob(key: string, path: string): Promise<void> {
    const object = await this.env.BLOBS.get(key)

    if (!object) throw new Error("An attached file is no longer stored")

    const container = await this.container()

    const process = await container.exec(
      ["sh", "-c", 'mkdir -p "$(dirname "$1")" && cat > "$1"', "sh", path],
      { stdin: "pipe", stdout: "pipe", stderr: "combined" },
    )

    if (!process.stdin) throw new Error("Could not write an attached file")

    await object.body.pipeTo(process.stdin)

    const { exitCode } = await process.output()

    if (exitCode !== 0) throw new Error(`Writing an attached file failed (exit ${exitCode})`)
  }

  /** Starts the container if needed and reports the installed engines. */
  async check(): Promise<SandboxCheck> {
    const codex = await this.run(["codex", "--version"])
    const claude = await this.run(["claude", "--version"]).catch(() => "not installed")

    return { running: this.ctx.container?.running ?? false, codex, claude }
  }

  /**
   * Starts the CLI's own sign-in and returns what the user needs: a link plus a code to type there
   * (Codex), or a link whose resulting code comes back through `submitLoginCode` (Claude). The CLI
   * keeps waiting in the container. The pending sign-in is kept in storage, so a device-code
   * sign-in survives this object being evicted.
   */
  async startLogin(engineId: string): Promise<LoginPrompt> {
    const pending = await this.pendingLogin()
    const live = pending?.prompt.kind === "device" || this.loginProcess !== null

    if (pending?.engineId === engineId && pending.prompt.expiresAt > Date.now() && live) {
      return pending.prompt
    }

    this.loginProcess?.kill()
    await this.endLogin()

    const flow = loginFlow(engineId)
    const container = await this.container()

    // Stay up while the user signs in; the normal idle timeout comes back with the next call.
    await container.setInactivityTimeout(LOGIN_TTL_MS + 60_000)
    await this.run(["sh", "-c", `rm -rf ${LOGIN_HOME} && mkdir -p ${LOGIN_HOME}`])

    const process = await container.exec(flow.cmd, {
      cwd: "/workspace",
      env: { HOME: "/home/agent", PATH: "/usr/local/bin:/usr/bin:/bin", ...flow.env(LOGIN_HOME) },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "combined",
    })

    if (!process.stdout) throw new Error("The sign-in process has no stdout")

    const reader = process.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let prompt: LoginPrompt | null = null

    this.loginOutput = ""

    while (!prompt) {
      const { done, value } = await reader.read()

      if (done) throw new Error(`Sign-in did not start: ${this.loginOutput.trim().slice(-300)}`)

      this.loginOutput += value
      prompt = parseLoginPrompt(flow.kind, this.loginOutput, Date.now())
    }

    await this.ctx.storage.put(LOGIN_KEY, { engineId, prompt } satisfies PendingLogin)
    this.loginProcess = process

    // Keep reading: a paste-back sign-in prints its token here. A failed exit is reported while
    // this object stays in memory; a device sign-in's success is read from its login file.
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read()

        if (done) break

        this.loginOutput += value
      }

      const exitCode = await process.exitCode

      if (this.loginProcess === process && exitCode !== 0) {
        this.loginFailure = "Sign-in was cancelled or the code expired"
      }
    })()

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
    const loginFile = await this.run(["cat", `${LOGIN_HOME}/${flow.loginFile}`]).catch(() => null)

    process.kill()
    await this.run(["rm", "-rf", LOGIN_HOME]).catch(() => undefined)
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
      const loginFile = await this.run(["cat", `${LOGIN_HOME}/${file}`]).catch(() => null)

      if (loginFile) {
        await this.run(["rm", "-rf", LOGIN_HOME])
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

  private async pendingLogin(): Promise<PendingLogin | null> {
    return (await this.ctx.storage.get<PendingLogin>(LOGIN_KEY)) ?? null
  }

  private async endLogin(): Promise<void> {
    this.loginProcess = null
    this.loginOutput = ""
    this.loginFailure = null
    await this.ctx.storage.delete(LOGIN_KEY)
  }

  /**
   * Runs a shell command for a watch routine, in `cwd`, with no credentials in its environment.
   * Returns its exit code and output (stdout and stderr together), capped.
   */
  async runCommand(command: string, cwd: string): Promise<{ exitCode: number; output: string }> {
    const container = await this.container()

    await this.run(["mkdir", "-p", cwd])

    const process = await container.exec(["sh", "-c", command], {
      cwd,
      env: { HOME: "/home/agent", PATH: "/usr/local/bin:/usr/bin:/bin" },
      stdout: "pipe",
      stderr: "combined",
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
    })

    const { exitCode, stdout } = await process.output()

    return { exitCode, output: decoder.decode(stdout).slice(0, COMMAND_OUTPUT_MAX) }
  }

  /** The models a CLI offers for this login, asked of the CLI itself (one throwaway session). */
  async listModels(engineId: string, credentials: AcpCredentials): Promise<AcpModel[]> {
    // Two CLIs refreshing one login at once would race its rotating refresh token; the hub keeps
    // its cached list and tries again later.
    if (this.stops.size > 0) throw new Error("A turn is running; listing models later")

    // Its own state dir: a turn may be running Codex at the same time.
    const launch = acpLaunch(engineId, credentials, `/home/agent/.models-${engineId}`)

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
      await this.resealLogins(engineId, launch.files)
    }
  }

  /** Runs one turn of a CLI agent over ACP, reporting events and permission asks to `bridge`. */
  /**
   * Saves logins a CLI rewrote back to the user's vault. Claude's refresh token changes each time it
   * is used, so a refresh that is not saved leaves the vault with a dead login hours later. Runs
   * after every CLI process: turns, failed turns and model listings.
   */
  private async resealLogins(
    engineId: string,
    files: readonly { path: string; content: string; login?: true }[],
  ): Promise<void> {
    const userId = this.ctx.id.name
    const provider = engineById(engineId)?.keyProvider

    if (isUndefined(userId) || !provider) return

    for (const file of files.filter((entry) => entry.login)) {
      const content = await this.run(["cat", file.path]).catch(() => null)

      if (content?.trim() && content.trim() !== file.content.trim()) {
        const hub = await getAgentByName(this.env.USER_HUB, userId)

        await hub.resealLogin({ provider, key: content })
      }
    }
  }

  /**
   * Which turns' prompts went to a CLI, kept in storage: a turn handed over again after this
   * object or its container restarted is checked against the CLI's session before it runs.
   */
  private deliveries(): DeliveryLog {
    const read = async () =>
      z
        .array(z.string())
        .catch([])
        .parse((await this.ctx.storage.get(DELIVERIES_KEY)) ?? [])

    return {
      prompted: async (deliveryId) => (await read()).includes(deliveryId),
      markPrompted: async (deliveryId) => {
        await this.ctx.storage.put(DELIVERIES_KEY, rememberDelivery(await read(), deliveryId))
      },
    }
  }

  /** Cancels a running turn (`session/cancel` to its CLI); it then ends with `cancelled`. */
  stopTurn(stopKey: string): void {
    this.stops.get(stopKey)?.abort()
  }

  /** Sends a message into a running turn, when its CLI can take it (see `SteerOutcome`). */
  async steerTurn(stopKey: string, text: string): Promise<SteerOutcome> {
    return (await this.steers.get(stopKey)?.steer(text)) ?? "idle"
  }

  /**
   * Puts a bot's folder back to a checkpoint (`restoreCheckpoint`); the folder as it was is kept
   * for an undo. The BotAgent refuses while one of the bot's turns runs.
   */
  async restoreFiles(input: RestoreFilesInput): Promise<RestoreResult> {
    const { botId, ref } = RestoreFilesInput.parse(input)

    return restoreCheckpoint((argv) => this.run(argv), checkpointPlace(`/workspace/${botId}`), ref)
  }

  async runAcpTurn(turn: SandboxTurn, bridge: AcpBridge): Promise<SandboxTurnResult> {
    // Register before any await so a Stop during setup always finds this turn's controller.
    const stop = new AbortController()
    const steering = new TurnSteer()

    this.stops.set(turn.stopKey, stop)
    this.steers.set(turn.stopKey, steering)

    try {
      const launch = acpLaunch(turn.engineId, turn.credentials)
      const container = await this.container()

      await this.run(["mkdir", "-p", turn.cwd])

      for (const file of launch.files) await this.writeFile(file.path, file.content)

      // This bot's skills only: another bot's (or a removed skill) must not linger from an earlier turn.
      await this.run(["rm", "-rf", launch.skillsDir])

      for (const skill of turn.skills) {
        await this.writeFile(`${launch.skillsDir}/${skill.name}/SKILL.md`, skill.markdown)

        for (const file of skill.files.filter((entry) => isSafeSkillPath(entry.path))) {
          await this.writeFile(`${launch.skillsDir}/${skill.name}/${file.path}`, file.content)
        }
      }

      for (const file of turn.files ?? []) {
        const path = `${turn.cwd}/${file.path}`
        const present = await this.exists(path)

        if (!present) await this.copyBlob(file.key, path)
      }

      // A Stop during setup already aborted `stop`; never launch an unaborted CLI.
      if (stop.signal.aborted) throw new Error("The turn was stopped")

      // The launch sets PATH and HOME itself and only the credential variables it chose.
      const process = await container.exec(launch.cmd, {
        cwd: turn.cwd,
        env: { ...launch.env, ...turnLaunchEnv(turn.engineId, turn.model) },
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

      // The bot's folder before the turn, so the turn's changes can be diffed after it.
      const place = checkpointPlace(turn.cwd)
      const exec = (argv: string[]) => this.run(argv)

      try {
        const checkpoint = turn.chat
          ? await beginCheckpoint(exec, place, turn.chat, turn.chatTurn)
          : null

        try {
          const result = await runAcpTurn(
            { stdin: process.stdin, stdout: process.stdout },
            turn,
            bridge,
            stop.signal,
            steering,
            this.deliveries(),
          ).catch((cause: unknown) => {
            const reason = errorMessage(cause, "Unknown error")
            const detail = stderrTail.trim().split("\n").slice(-3).join(" ").slice(0, 600)

            throw new Error(detail ? `${reason} (${turn.engineId}: ${detail})` : reason)
          })

          return result
        } finally {
          // Also after a failed or stopped turn: whatever it changed is in the folder now.
          const changes = checkpoint ? await finishCheckpoint(exec, place, checkpoint) : null

          if (changes) await Promise.resolve(bridge.event(changes)).catch(() => undefined)
        }
      } finally {
        // Always kill the CLI, even if checkpoint setup or teardown failed.
        process.kill()
        // Also after a failed turn: the CLI may have rotated its login before it failed.
        await this.resealLogins(turn.engineId, launch.files)
      }
    } finally {
      this.stops.delete(turn.stopKey)
      this.steers.delete(turn.stopKey)
    }
  }
}
