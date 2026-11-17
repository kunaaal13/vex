import { type AcpCredentials, acpLaunch } from "@vex/core/engines/acp-profiles"
import type { DeliveryLog } from "@vex/core/engines/delivery"
import { CheckpointRef, type RestoreResult } from "@vex/core/engines/events"
import { isSafeSkillPath } from "@vex/core/skills/skill-bundle"
import { errorMessage } from "@vex/core/utils/errors"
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

/** Persist rotated credentials after every CLI attempt, including failed attempts. */
type ResealLogins = (
  engineId: string,
  files: readonly { path: string; content: string; login?: true }[],
) => Promise<void>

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

  constructor(
    private readonly container: ExecutionContainer,
    private readonly deliveryLog: DeliveryLog,
    private readonly resealLogins: ResealLogins,
  ) {}

  /** The models a CLI offers for this login, asked of the CLI itself (one throwaway session). */
  async listModels(engineId: string, credentials: AcpCredentials): Promise<AcpModel[]> {
    // Two CLIs refreshing one login at once would race its rotating refresh token; the hub keeps
    // its cached list and tries again later.
    if (this.stops.size > 0) throw new Error("A turn is running; listing models later")

    // Its own state dir: a turn may be running Codex at the same time.
    const launch = acpLaunch(engineId, credentials, `/home/agent/.models-${engineId}`)

    const container = await this.container.container()
    const cwd = "/workspace"

    for (const file of launch.files) await this.container.writeFile(file.path, file.content)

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

    try {
      const launch = acpLaunch(turn.engineId, turn.credentials)
      const container = await this.container.container()

      await this.container.run(["mkdir", "-p", turn.cwd])

      for (const file of launch.files) await this.container.writeFile(file.path, file.content)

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
      const exec = (argv: string[]) => this.container.run(argv)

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
        await this.resealLogins(turn.engineId, launch.files)
      }
    } finally {
      this.stops.delete(turn.stopKey)
      this.steers.delete(turn.stopKey)
    }
  }
}
