import { z } from "zod"

import { AttachmentId } from "./attachments"
import { EngineEvent } from "./engine-event"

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

/** One turn, as the runner runs it (the cloud sandbox's turn, minus credentials). */
export const RunnerTurn = z.object({
  engineId: RunnerEngine,
  /** The bot's folder, relative to the runner's workspace root. */
  folder: z.string(),
  model: z.string(),
  text: z.string(),
  persona: z.string(),
  mode: z.string().optional(),
  transcript: z.string(),
  resumeCursor: z.string().nullable(),
  mcpServers: z.array(McpServer),
  /** The bot's skills as `SKILL.md` files; the runner writes them as project skills in `folder`. */
  skills: z
    .array(z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), markdown: z.string() }))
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
          .regex(/^attachments\/\d+\/[^/\\]+$/, "An attachment path is attachments/<seq>/<name>"),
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
})

/** Kriyabot → runner. */
export const ToRunner = z.discriminatedUnion("type", [
  z.object({ type: z.literal("turn.start"), turnId: z.string(), turn: RunnerTurn }),
  /** Stop a running turn: the runner cancels its prompt; the turn ends with `cancelled`. */
  z.object({ type: z.literal("turn.cancel"), turnId: z.string() }),
  z.object({ type: z.literal("permission.result"), askId: z.string(), allow: z.boolean() }),
  z.object({ type: z.literal("models.list"), requestId: z.string(), engineId: RunnerEngine }),
])

export type ToRunner = z.infer<typeof ToRunner>

/** Runner → Kriyabot. */
export const FromRunner = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    name: z.string().max(80),
    engines: z.array(RunnerEngine),
    version: z.string(),
  }),
  z.object({ type: z.literal("turn.event"), turnId: z.string(), event: EngineEvent }),
  z.object({
    type: z.literal("permission.ask"),
    turnId: z.string(),
    askId: z.string(),
    ask: PermissionAsk,
  }),
  z.object({
    type: z.literal("turn.done"),
    turnId: z.string(),
    result: z.object({
      resumeCursor: z.string(),
      stopReason: z.string(),
      resumed: z.boolean(),
      models: z.array(AcpModel),
    }),
  }),
  z.object({ type: z.literal("turn.failed"), turnId: z.string(), error: z.string() }),
  z.object({
    type: z.literal("models.result"),
    requestId: z.string(),
    models: z.array(AcpModel),
    error: z.string().optional(),
  }),
])

export type FromRunner = z.infer<typeof FromRunner>

/** A runner as Settings lists it. */
export const RunnerSummary = z.object({
  id: z.string(),
  name: z.string(),
  engines: z.array(RunnerEngine),
  online: z.boolean(),
  lastSeenAt: z.int().nullable(),
  createdAt: z.int(),
})

export type RunnerSummary = z.infer<typeof RunnerSummary>

/** `POST /runner/pair`: the one-time code from Settings, and what to call this machine. */
export const PairRunnerInput = z.object({
  code: z.string().trim().min(6).max(20),
  name: z.string().trim().min(1).max(80),
})

export type PairRunnerInput = z.infer<typeof PairRunnerInput>

export const RunnerIdInput = z.object({ runnerId: z.string().min(1) })

export type RunnerIdInput = z.infer<typeof RunnerIdInput>
