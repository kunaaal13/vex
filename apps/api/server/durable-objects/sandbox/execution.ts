import { type AcpCredentials, type AcpLaunch, acpLaunch } from "@vex/core/engines/acp-profiles"
import type { DeliveryLog } from "@vex/core/engines/delivery"
import { CheckpointRef, type RestoreResult } from "@vex/core/engines/events"
import { isSafeSkillPath } from "@vex/core/skills/skill-bundle"
import { errorMessage } from "@vex/core/utils/errors"
import { sha256Text } from "@vex/core/utils/hash"
import {
  type AcpBridge,
  type AcpModel,
  type AcpTurn,
  type AcpTurnResult,
  listAcpModels,
  runAcpTurn,
  type SteerOutcome,
  TurnSteer,
  turnLaunchEnv,
} from "@vex/engines/acp-client"
import {
  beginCheckpoint,
  type CheckpointPlace,
  finishCheckpoint,
  restoreCheckpoint,
} from "@vex/engines/checkpoints"
import { z } from "zod"

import type { SandboxContainer } from "./container"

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

/** CLI completion returned to the BotAgent. */
export type SandboxTurnResult = AcpTurnResult

/** `restoreFiles`: put one bot's folder back to a checkpoint. */
export const RestoreFilesInput = z.object({ botId: z.int().positive(), ref: CheckpointRef })

/** Validated checkpoint restoration request. */
export type RestoreFilesInput = z.infer<typeof RestoreFilesInput>

/**
 * Where a bot folder's checkpoints live: beside the bot folders, not in one, so a bot never sees
 * or commits them.
 */
function checkpointPlace(cwd: string): CheckpointPlace {
  return { gitDir: `/workspace/.checkpoints/${cwd.split("/").at(-1) ?? "bot"}.git`, workTree: cwd }
}

/** Persists a login a CLI rewrote (its rotated refresh token) back to the user's vault. */
type ResealLogin = (engineId: string, login: string, previousHash: string) => Promise<boolean>

/** A file a CLI launch writes; `login` marks one the CLI may rewrite when it refreshes. */
type LaunchFile = AcpLaunch["files"][number]

/** The newest login an engine's CLI wrote here, and the logins it replaced. */
interface LoginRefresh {
  fresh: string
  freshHash: string
  stale: Set<string>
}

interface EngineLogin {
  /** Only fingerprints are retained once an in-flight rotation or its lineage is rejected. */
  replacement?: LoginRefresh
  invalidated: Set<string>
}

interface LoginTransition {
  previous: string
  fresh: string
}

interface ExecutionContainer extends Pick<
  SandboxContainer,
  "run" | "writeFile" | "exists" | "copyBlob"
> {
  container(): Promise<Pick<Container, "exec">>
}

/** Owns turn cancellation, steering, checkpoint teardown and credential refresh as one lifecycle. */
export class SandboxExecution {
  /** Running turns, by their `stopKey`, so the bot can stop one. */
  private readonly stops = new Map<string, AbortController>()
  /** Running turns' steering handles, by `stopKey`. */
  private readonly steers = new Map<string, TurnSteer>()
  /**
   * The tail of each engine's queue. One engine's CLIs share a state folder, skills folder and
   * rotating login, so they run one at a time (an interim guard until each turn gets its own).
   */
  private readonly engineQueues = new Map<string, Promise<void>>()
  /** Refresh receipts and rejected source fingerprints, scoped to an engine's launch queue. */
  private readonly logins = new Map<string, EngineLogin>()
  private readonly pendingLoginRefreshes = new Map<string, LoginTransition>()

  constructor(
    private readonly container: ExecutionContainer,
    private readonly deliveryLog: DeliveryLog,
    private readonly resealLogin: ResealLogin,
  ) {}

  /** The models a CLI offers for this login, asked of the CLI itself (one throwaway session). */
  async listModels(engineId: string, credentials: AcpCredentials): Promise<AcpModel[]> {
    // Two CLIs refreshing one login at once would race its rotating refresh token; the hub keeps
    // its cached list and tries again later.
    if (this.stops.size > 0) throw new Error("A turn is running; listing models later")

    // Its own state dir: a turn may be running Codex at the same time.
    const launch = acpLaunch(engineId, credentials, `/home/agent/.models-${engineId}`)
    const release = await this.queue(engineId)

    try {
      const files = await this.resolveLaunchFiles(engineId, launch)
      const container = await this.container.container()
      const cwd = "/workspace"

      await this.writeLaunchFiles(files)

      const process = await container.exec(launch.cmd, {
        cwd,
        env: launch.env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      })

      try {
        if (!process.stdin || !process.stdout) throw new Error("The engine process has no stdio")

        return await listAcpModels({ stdin: process.stdin, stdout: process.stdout }, cwd)
      } finally {
        process.kill()
        await this.resealLoginsSafely(engineId, files)
      }
    } finally {
      release()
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

    return restoreCheckpoint(
      (argv) => this.container.run(argv),
      checkpointPlace(`/workspace/${botId}`),
      ref,
    )
  }

  async runAcpTurn(turn: SandboxTurn, bridge: AcpBridge): Promise<SandboxTurnResult> {
    // Register before any await so a Stop during setup always finds this turn's controller.
    const stop = new AbortController()
    const steering = new TurnSteer()

    this.stops.set(turn.stopKey, stop)
    this.steers.set(turn.stopKey, steering)

    let release: (() => void) | undefined

    try {
      const launch = acpLaunch(turn.engineId, turn.credentials)

      release = await this.queue(turn.engineId, stop.signal)

      const files = await this.resolveLaunchFiles(turn.engineId, launch)
      const container = await this.container.container()

      await this.container.run(["mkdir", "-p", turn.cwd])
      await this.writeLaunchFiles(files)

      // This bot's skills only: another bot's (or a removed skill) must not linger from an earlier turn.
      await this.container.run(["rm", "-rf", launch.skillsDir])

      for (const skill of turn.skills) {
        await this.container.writeFile(`${launch.skillsDir}/${skill.name}/SKILL.md`, skill.markdown)

        for (const file of skill.files.filter((entry) => isSafeSkillPath(entry.path))) {
          await this.container.writeFile(
            `${launch.skillsDir}/${skill.name}/${file.path}`,
            file.content,
          )
        }
      }

      for (const file of turn.files ?? []) {
        const path = `${turn.cwd}/${file.path}`
        const present = await this.container.exists(path)

        if (!present) await this.container.copyBlob(file.key, path)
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

      try {
        if (!process.stdin || !process.stdout) throw new Error("The engine process has no stdio")

        // Keep the CLI's last stderr lines: they explain failures that reach us as bare JSON-RPC errors.
        let stderrTail = ""

        void process.stderr
          ?.pipeThrough(new TextDecoderStream())
          .pipeTo(
            new WritableStream({
              write(chunk) {
                stderrTail = (stderrTail + chunk).slice(-2000)
              },
            }),
          )
          .catch(() => undefined)

        // The bot's folder before the turn, so the turn's changes can be diffed after it.
        const place = checkpointPlace(turn.cwd)
        const exec = (argv: string[]) => this.container.run(argv)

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
            this.deliveryLog,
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
        await this.resealLoginsSafely(turn.engineId, files)
      }
    } finally {
      release?.()
      this.stops.delete(turn.stopKey)
      this.steers.delete(turn.stopKey)
    }
  }

  /**
   * Waits for this engine's earlier CLIs to finish; the returned function lets the next one run.
   * A stop while waiting leaves the queue at once.
   */
  private async queue(engineId: string, signal?: AbortSignal): Promise<() => void> {
    const previous = this.engineQueues.get(engineId) ?? Promise.resolve()
    let resolveDone: (() => void) | undefined

    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const release = () => resolveDone?.()
    const tail = previous.then(() => done)

    this.engineQueues.set(engineId, tail)
    void tail.then(() => this.dequeue(engineId, tail))

    const stopped = new Promise<never>((_resolve, reject) => {
      const stop = () => reject(new Error("The turn was stopped"))

      if (signal?.aborted) stop()

      signal?.addEventListener("abort", stop, { once: true })
    })

    try {
      await Promise.race([previous, stopped])
    } catch (cause) {
      release()

      throw cause
    }

    return release
  }

  /** Forgets an engine's queue once its last CLI is done, unless another joined it since. */
  private dequeue(engineId: string, tail: Promise<void>): void {
    if (this.engineQueues.get(engineId) === tail) this.engineQueues.delete(engineId)
  }

  /** Resolves login receipts before any launch can write a superseded credential. */
  private async resolveLaunchFiles(engineId: string, launch: AcpLaunch): Promise<LaunchFile[]> {
    if (!launch.files.some((file) => file.login)) return launch.files

    await this.persistLoginRefresh(engineId)

    const state = this.logins.get(engineId)

    if (!state) return launch.files

    const { replacement, invalidated } = state

    return Promise.all(
      launch.files.map(async (file) => {
        if (!file.login) return file

        const hash = await sha256Text(file.content.trim())

        if (invalidated.has(hash))
          throw new Error("The saved CLI sign-in has changed. Try again with the current sign-in.")

        return replacement?.stale.has(hash) ? { ...file, content: replacement.fresh } : file
      }),
    )
  }

  private async writeLaunchFiles(files: readonly LaunchFile[]): Promise<void> {
    for (const file of files) await this.container.writeFile(file.path, file.content)
  }

  /**
   * `resealLogins` after a CLI exits, reported on its own: a login that could not be saved must not
   * turn a finished turn into a failed one or hide why a failed one failed. The refreshed login is
   * still remembered here, so the next turn on this engine starts from it.
   */
  private async resealLoginsSafely(engineId: string, files: readonly LaunchFile[]): Promise<void> {
    // The engine only: the error may come from the vault, and a login never reaches a log.
    await this.resealLogins(engineId, files).catch(() => {
      console.error("sandbox.login_reseal_failed", engineId)
    })
  }

  /**
   * Seals back each login the CLI rewrote, after every CLI process (failed turns too: it may have
   * refreshed first). The vault's copy may be older than a queued turn's, so it is remembered here.
   */
  private async resealLogins(engineId: string, files: readonly LaunchFile[]): Promise<void> {
    for (const file of files) {
      if (!file.login) continue

      const content = await this.container.run(["cat", file.path]).catch(() => null)

      if (!content?.trim() || content.trim() === file.content.trim()) continue

      this.pendingLoginRefreshes.set(engineId, { previous: file.content, fresh: content })
      // A lost receipt must not replace the CLI's result. The next login-backed launch retries.
      await this.persistLoginRefresh(engineId).catch(() => undefined)
    }
  }

  private async persistLoginRefresh(engineId: string): Promise<void> {
    const pending = this.pendingLoginRefreshes.get(engineId)

    if (!pending) return

    const previousHash = await sha256Text(pending.previous.trim())
    const freshHash = await sha256Text(pending.fresh.trim())
    const accepted = await this.resealLogin(engineId, pending.fresh, previousHash).catch(() => {
      throw new Error("Could not confirm the saved CLI sign-in. Try again.")
    })
    const state: EngineLogin = this.logins.get(engineId) ?? { invalidated: new Set<string>() }

    this.pendingLoginRefreshes.delete(engineId)
    this.logins.set(engineId, state)

    if (!accepted) {
      state.invalidated.add(previousHash)
      state.invalidated.add(freshHash)
    }

    const replacement = state.replacement

    if (replacement && (!accepted || replacement.freshHash !== previousHash)) {
      // A changed sign-in supersedes the whole old chain, not only the last source.
      for (const hash of replacement.stale) state.invalidated.add(hash)

      state.invalidated.add(replacement.freshHash)
      delete state.replacement
    }

    if (!accepted) return

    const stale = state.replacement?.stale ?? new Set<string>()

    stale.add(previousHash)
    state.replacement = { fresh: pending.fresh, freshHash, stale }
  }
}
