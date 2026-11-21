import { z } from "zod"

import { ViewAppearance, ViewPreview } from "../attachments/html-view-schema"
import { AttachmentId } from "../attachments/schema"
import { CheckpointRef, EngineEvent, FileDiff, RestoreResult } from "../engines/events"
import { ObsidianAction } from "../plugins/obsidian"
import {
  DirListing,
  GitAction,
  GitResult,
  ProjectId,
  ProjectPath,
  WorktreeRemoval,
} from "../projects/schema"

/**
 * The local runner: a small program on the user's own machine that runs CLI engine turns there
 * (with the machine's own logins and files) instead of in the cloud sandbox. It holds one
 * WebSocket to the user's RunnerHub; these are the messages on it.
 */

/** CLI engines a runner can drive. */
export const RunnerEngine = z.enum(["codex", "claude-code"])

export type RunnerEngine = z.infer<typeof RunnerEngine>

const McpServer = z.object({
  type: z.literal("http"),
  name: z.string(),
  url: z.string(),
  headers: z.array(z.object({ name: z.string(), value: z.string() })),
})

/**
 * A worktree chat's own git worktree: the runner makes it at `<project>/.vex/worktrees/<slug>`
 * on `branch` before the chat's first turn, then runs `setupCommand` in it.
 */
export const RunnerWorktree = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
  branch: z.string().min(1).max(200),
  setupCommand: z.string().max(2000).nullable(),
})

export type RunnerWorktree = z.infer<typeof RunnerWorktree>

/**
 * A project chat's working folder on the runner: the project folder (`checkout`), or a worktree of
 * it. The runner checks the project folder is an existing folder under the user's home first.
 */
export const RunnerProject = z.object({
  id: ProjectId,
  path: ProjectPath,
  /** Set for a worktree chat; only sent to runners with the `worktrees` capability. */
  worktree: RunnerWorktree.optional(),
})

export type RunnerProject = z.infer<typeof RunnerProject>

/** A bot's folder, as in `RunnerTurn.folder`: one plain name under the runner's root. */
const BotFolder = z.string().regex(/^[\w-]+$/)

/** One turn, as the runner runs it (the cloud sandbox's turn, minus credentials). */
export const RunnerTurn = z.object({
  engineId: RunnerEngine,
  /** The bot's folder, relative to the runner's workspace root: one plain name, never a path. */
  folder: BotFolder,
  /**
   * Set for a project chat: the turn runs in the project's folder instead of `folder`, with its
   * checkpoints kept under the runner's root. Only sent to runners with the `projects` capability.
   */
  project: RunnerProject.optional(),
  model: z.string(),
  text: z.string(),
  persona: z.string(),
  mode: z.string().optional(),
  transcript: z.string(),
  resumeCursor: z.string().nullable(),
  mcpServers: z.array(McpServer),
  /**
   * The Vex tools this turn's gateway serves. Only a gateway call naming one of them is hidden and
   * has its CLI ask answered for the gateway. Absent from older hubs: the gateway prefix alone.
   */
  gatewayTools: z.array(z.string().max(200)).max(1000).optional(),
  /** The chat the turn belongs to, for checkpoints of the bot's folder; absent from older hubs. */
  chat: z.string().optional(),
  /** The turn's id in its chat, so its before-capture is kept for a revert; absent from older hubs. */
  chatTurn: z.int().positive().optional(),
  /** `text` is one of the CLI's slash commands: it goes alone, with no preamble; absent: false. */
  command: z.boolean().optional(),
  /**
   * Names this delivery of the user's message (`deliveryIdOf` in `@vex/engines/delivery`): a
   * turn handed over again after a restart runs only if its CLI session shows it never arrived.
   * Absent from older hubs.
   */
  deliveryId: z.string().max(400).optional(),
  /** The bot's skills as `SKILL.md` files; the runner writes them as project skills in `folder`. */
  skills: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
        markdown: z.string(),
        /** Its other files (references, scripts), relative to its folder; never run by Vex. */
        files: z.array(z.object({ path: z.string().max(300), content: z.string() })).default([]),
      }),
    )
    .default([]),
  /**
   * Files the user attached to this turn's message. The runner downloads each from
   * `GET /runner/attachments/<id>` (its own bearer token) to `path`, relative to `folder`.
   */
  attachments: z
    .array(
      z.object({
        id: AttachmentId,
        path: z
          .string()
          .regex(
            /^(?:\.(?:kriya|vex)\/)?attachments\/\d+\/[^/\\]+$/,
            "An attachment path is attachments/<seq>/<name>, under .kriya/ or .vex/ in a project",
          ),
      }),
    )
    .default([]),
})

export type RunnerTurn = z.infer<typeof RunnerTurn>

const AcpModel = z.object({ id: z.string(), name: z.string() })

/** ACP tool kinds, which decide how an ask is gated. */
export const RunnerToolKind = z.enum([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
])

const PermissionAsk = z.object({
  callId: z.string(),
  title: z.string(),
  kind: RunnerToolKind,
  input: z.unknown(),
  /** Exactly what is asked for (the command or file); absent from runners before it existed. */
  scope: z.string().max(200).optional(),
  /** The files it would change; absent from runners before it existed. */
  diffs: z.array(FileDiff).optional(),
  /** The CLI subagent call whose step asks; absent from runners before it existed. */
  parentCallId: z.string().nullable().optional(),
})

/** The runner protocol this build speaks (3: project chats and folder listings). */
export const RUNNER_PROTOCOL = 3

/**
 * The oldest runner protocol the hub still gives turns. A runner whose `hello` carries a lower one
 * (or none: the first runners) is told to update; newer features are gated on capabilities.
 */
export const MIN_RUNNER_PROTOCOL = 2

/** Paired runners receive this close code when the account loses access. */
export const RUNNER_ACCOUNT_DISABLED_CLOSE = 4002

/** A disconnected turn can resume within this window. */
export const RUNNER_OFFLINE_GRACE_MS = 3 * 60_000

/** What this build's runner can do, sent in `hello`; the hub gates features on these flags. */
export const RunnerCapability = z.enum([
  /** Turns outlive a dropped socket: numbered messages, replayed after `welcome`. */
  "resume",
  /** Enforces managed compute deadlines on the runner itself. */
  "turn-deadline",
  /** Cleaned up old adapters before hello and waits for managed adapters to stop. */
  "turn-cleanup",
  /** Downloads `RunnerTurn.attachments` before the turn. */
  "attachments",
  /** Writes `RunnerTurn.skills` as project skills. */
  "skills",
  /** Takes `turn.steer`: a message into a running turn, answered with `turn.steered`. */
  "steer",
  /** Takes `files.restore`: puts a bot's folder back to a checkpoint. */
  "restore",
  /** Takes `view.preview`: loads a bot's HTML view in a hidden window (the desktop app only). */
  "preview",
  /** Runs `RunnerTurn.project` turns in the project folder and answers `dirs.list`. */
  "projects",
  /** Makes `RunnerProject.worktree` before a turn and takes `worktree.remove`. */
  "worktrees",
  /** Takes `git.run`: status, commit, push and pull requests in a project chat's folder. */
  "git",
  /** Takes `guard.review`: scores a proposed tool call with a local auto-200m-2 model. */
  "guard",
  /** Takes `obsidian.call`: scoped reads and writes in an Obsidian vault under the home. */
  "obsidian",
  /** Installed as a standalone service by our Linux CLI, which can uninstall it on request. */
  "uninstall-service",
])

/** How a steer went. `failed` means unconfirmed, not a definite refusal. */
export const SteerOutcome = z.enum(["injected", "idle", "unsupported", "failed"])

export type SteerOutcome = z.infer<typeof SteerOutcome>

export type RunnerCapability = z.infer<typeof RunnerCapability>

/**
 * The app-level keepalive frames, as exact strings: the hub answers `ping` without waking
 * (`setWebSocketAutoResponse`), and a runner that hears nothing for a while drops a half-open socket.
 */
export const RUNNER_PING = JSON.stringify({ type: "ping" })

/** The hub's answer to {@link RUNNER_PING}. */
export const RUNNER_PONG = JSON.stringify({ type: "pong" })

/** A turn the runner still holds when it (re)connects: the last `seq` it sent and its open asks. */
const LiveTurn = z.object({
  turnId: z.string(),
  seq: z.int().min(0),
  asks: z.array(z.string()).default([]),
})

/** `RunnerHub.restoreFiles`: put a bot's folder on a runner back to a checkpoint. */
export const RunnerRestoreInput = z.object({
  runnerId: z.string().min(1),
  folder: BotFolder,
  ref: CheckpointRef,
  /** A project chat's folder instead of the bot's. */
  project: RunnerProject.optional(),
})

export type RunnerRestoreInput = z.infer<typeof RunnerRestoreInput>

/** `RunnerHub.removeWorktree`: remove a worktree chat's worktree (and merged branch) on a runner. */
export const RunnerWorktreeRemoveInput = z.object({
  runnerId: z.string().min(1),
  project: RunnerProject.required({ worktree: true }),
  deleteBranch: z.boolean(),
})

export type RunnerWorktreeRemoveInput = z.infer<typeof RunnerWorktreeRemoveInput>

/** `RunnerHub.runGit`: one git action in a project chat's folder on a runner. */
export const RunnerGitInput = z.object({
  runnerId: z.string().min(1),
  project: RunnerProject,
  action: GitAction,
})

export type RunnerGitInput = z.infer<typeof RunnerGitInput>

/** Vex → runner. */
export const ToRunner = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("turn.start"),
    turnId: z.string(),
    turn: RunnerTurn,
    expiresAt: z.number().int().positive().optional(),
  }),
  /** Stop a running turn: the runner cancels its prompt; the turn ends with `cancelled`. */
  z.object({ type: z.literal("turn.cancel"), turnId: z.string() }),
  /** Send `text` into a running turn; only to runners with the `steer` capability. */
  z.object({
    type: z.literal("turn.steer"),
    turnId: z.string(),
    steerId: z.string(),
    text: z.string().max(100_000),
  }),
  z.object({ type: z.literal("permission.result"), askId: z.string(), allow: z.boolean() }),
  z.object({ type: z.literal("models.list"), requestId: z.string(), engineId: RunnerEngine }),
  /** Put a bot's folder back to a checkpoint; only to runners with the `restore` capability. */
  z.object({
    type: z.literal("files.restore"),
    requestId: z.string(),
    folder: BotFolder,
    ref: CheckpointRef,
    /** A project chat's folder; only to runners with the `projects` capability. */
    project: RunnerProject.optional(),
  }),
  /** List a folder's child folders (the home when `path` is null); only to `projects` runners. */
  z.object({
    type: z.literal("dirs.list"),
    requestId: z.string(),
    path: ProjectPath.nullable(),
  }),
  /** Check a bot's view before it is shown; only to runners with the `preview` capability. */
  z.object({
    type: z.literal("view.preview"),
    requestId: z.string(),
    html: z.string(),
    appearance: ViewAppearance,
  }),
  /** Score a proposed tool call locally with `auto-200m-2`; only to runners with `guard`. */
  z.object({
    type: z.literal("guard.review"),
    requestId: z.string(),
    prompt: z.string().max(200_000),
  }),
  /**
   * Remove a chat's worktree (`project.worktree`), and its branch when `deleteBranch` and git calls
   * it merged; only to runners with the `worktrees` capability.
   */
  z.object({
    type: z.literal("worktree.remove"),
    requestId: z.string(),
    project: RunnerProject,
    deleteBranch: z.boolean(),
  }),
  /**
   * A git action the user clicked in a project chat's Changes drawer, run in that chat's folder
   * (its worktree, or the project folder) only; only to runners with the `git` capability.
   */
  z.object({
    type: z.literal("git.run"),
    requestId: z.string(),
    project: RunnerProject,
    action: GitAction,
  }),
  /**
   * One scoped vault action, only to runners with the `obsidian` capability. `path` is the vault
   * folder; `action` comes from `@vex/core/plugins/obsidian` and carries no absolute file path.
   */
  z.object({
    type: z.literal("obsidian.call"),
    requestId: z.string(),
    path: ProjectPath,
    action: ObsidianAction,
  }),
  /**
   * Uninstall this runner's standalone service; only to runners with the `uninstall-service`
   * capability (our Linux CLI user service supplies the synchronous uninstall callback). No
   * commands or paths travel here: the runner already knows what to tear down.
   */
  z.object({ type: z.literal("service.uninstall"), requestId: z.string() }),
  /**
   * The answer to `hello`. `resume`: turns the hub still waits on, with the last `seq` it got, so
   * the runner replays what came after. `drop`: turns the hub has given up on; the runner stops
   * them. Turn messages flow only after this, so replay comes before anything new.
   */
  z.object({
    type: z.literal("welcome"),
    resume: z.array(z.object({ turnId: z.string(), seq: z.int().min(0) })),
    drop: z.array(z.string()),
  }),
  /** The hub has every turn message up to `seq`; the runner frees them (and the turn, once ended). */
  z.object({ type: z.literal("turn.ack"), turnId: z.string(), seq: z.int().min(0) }),
  z.object({ type: z.literal("pong") }),
])

export type ToRunner = z.infer<typeof ToRunner>

/** A turn's messages carry `seq`: 1, 2, 3… per turn, so a reconnect replays the gap once. */
const Seq = z.int().min(1)

/** Runner → Vex. */
export const FromRunner = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    name: z.string().max(80),
    engines: z.array(RunnerEngine),
    version: z.string().max(40),
    /** Missing on the first runners, which predate resumable turns. */
    protocol: z.int().min(1).default(1),
    /** Free strings, so a newer runner's flags never fail an older hub's parse. */
    capabilities: z.array(z.string().max(40)).max(32).default([]),
    turns: z.array(LiveTurn).default([]),
  }),
  z.object({ type: z.literal("turn.event"), turnId: z.string(), seq: Seq, event: EngineEvent }),
  z.object({
    type: z.literal("permission.ask"),
    turnId: z.string(),
    seq: Seq,
    askId: z.string(),
    ask: PermissionAsk,
  }),
  z.object({
    type: z.literal("turn.done"),
    turnId: z.string(),
    seq: Seq,
    result: z.object({
      resumeCursor: z.string(),
      stopReason: z.string(),
      resumed: z.boolean(),
      models: z.array(AcpModel),
    }),
  }),
  z.object({ type: z.literal("turn.failed"), turnId: z.string(), seq: Seq, error: z.string() }),
  /** The answer to `turn.steer`. Not a turn message: a lost one only falls back to stop-and-rerun. */
  z.object({
    type: z.literal("turn.steered"),
    steerId: z.string(),
    outcome: SteerOutcome,
  }),
  z.object({
    type: z.literal("models.result"),
    requestId: z.string(),
    models: z.array(AcpModel),
    error: z.string().optional(),
  }),
  /** The answer to `files.restore`: what it did, or why it could not. */
  z.object({
    type: z.literal("files.restored"),
    requestId: z.string(),
    result: RestoreResult.optional(),
    error: z.string().optional(),
  }),
  /** The answer to `view.preview`: what the view did, or why it could not be checked. */
  z.object({
    type: z.literal("view.previewed"),
    requestId: z.string(),
    preview: ViewPreview.optional(),
    error: z.string().max(500).optional(),
  }),
  /** The answer to `guard.review`: the denial probability, or why it could not score. */
  z.object({
    type: z.literal("guard.reviewed"),
    requestId: z.string(),
    pDeny: z.number().min(0).max(1).optional(),
    error: z.string().max(500).optional(),
  }),
  /** The answer to `dirs.list`: the listing, or why there is none. */
  z.object({
    type: z.literal("dirs.listed"),
    requestId: z.string(),
    listing: DirListing.optional(),
    error: z.string().optional(),
  }),
  /** The answer to `worktree.remove`: what was removed, or why nothing was. */
  z.object({
    type: z.literal("worktree.removed"),
    requestId: z.string(),
    removed: WorktreeRemoval.optional(),
    error: z.string().optional(),
  }),
  /** The answer to `git.run`: how it went, or why it failed. */
  z.object({
    type: z.literal("git.result"),
    requestId: z.string(),
    result: GitResult.optional(),
    error: z.string().optional(),
  }),
  /** The answer to `obsidian.call`: bounded plain text or JSON, or why the action failed. */
  z.object({
    type: z.literal("obsidian.result"),
    requestId: z.string().uuid(),
    output: z.string().max(300_000).optional(),
    error: z.string().max(500).optional(),
  }),
  /** The answer to `service.uninstall`: that the service was removed, or why it was not. */
  z.object({
    type: z.literal("service.uninstalled"),
    requestId: z.string(),
    error: z.string().min(1).max(300).optional(),
  }),
  z.object({ type: z.literal("ping") }),
])

export type FromRunner = z.infer<typeof FromRunner>

/** The runner messages that belong to a turn and carry its `seq`. */
export type RunnerTurnMessage = Extract<
  FromRunner,
  { type: "turn.event" | "permission.ask" | "turn.done" | "turn.failed" }
>

/** A runner as Settings lists it. */
export const RunnerSummary = z.object({
  id: z.string(),
  name: z.string(),
  engines: z.array(RunnerEngine),
  online: z.boolean(),
  /** The runner's own version from its last `hello`, if it has connected. */
  version: z.string().nullable(),
  /** Too old to run turns here: it must be updated (`git pull && bun install`, then restart). */
  outdated: z.boolean(),
  capabilities: z.array(z.string()),
  lastSeenAt: z.int().nullable(),
  createdAt: z.int(),
})

export type RunnerSummary = z.infer<typeof RunnerSummary>

/** The setup and removal state of one account's Vex cloud computer. */
export const ManagedComputerStatus = z.union([
  z.object({ state: z.enum(["unavailable", "available"]) }),
  z.object({ state: z.enum(["setting-up", "ready", "removing"]), runnerId: z.uuid() }),
])

export type ManagedComputerStatus = z.infer<typeof ManagedComputerStatus>

/** `POST /runner/pair`: the one-time code from Settings, and what to call this machine. */
export const PairRunnerInput = z.object({
  code: z.string().trim().min(6).max(20),
  name: z.string().trim().min(1).max(80),
})

export type PairRunnerInput = z.infer<typeof PairRunnerInput>

/** A runner id, for the Settings actions on one runner. */
export const RunnerIdInput = z.object({ runnerId: z.string().min(1) })

export type RunnerIdInput = z.infer<typeof RunnerIdInput>

/** A paired computer's new name, as Settings → Computers shows it. Same bound as the runner's own. */
export const RenameRunnerInput = z.object({
  runnerId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
})

export type RenameRunnerInput = z.infer<typeof RenameRunnerInput>
