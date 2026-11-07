import { ClientApp, type McpServer, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk"
import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { z } from "zod"

import {
  eventsFromUpdate,
  type PermissionAsk,
  permissionAsk,
  permissionResponse,
} from "./acp-events"

/** Where a CLI turn reports to. The BotAgent implements it (over DO RPC). */
export interface AcpBridge {
  event: (event: EngineEvent) => void | Promise<void>
  permission: (ask: PermissionAsk) => Promise<boolean>
}

export interface AcpTurn {
  cwd: string
  /** The CLI's model id from `listAcpModels`, or "default" to keep the CLI's own choice. */
  model: string
  /** The user's message for this turn. */
  text: string
  /** The bot's persona: the session's system prompt, or the first prompt's preamble if the agent has no slot. */
  persona: string
  /** ACP session mode to switch to after opening the session, if the engine wants one. */
  mode?: string | undefined
  /** Earlier messages as text, replayed into a new session when the old one cannot be loaded. */
  transcript: string
  /** The CLI's session id from an earlier turn of this thread, to continue it. */
  resumeCursor: string | null
  /** MCP servers the CLI gets this turn: Kriyabot's own gateway, with a turn token. */
  mcpServers: McpServer[]
}

export interface AcpTurnResult {
  resumeCursor: string
  stopReason: string
  resumed: boolean
  /** The models the session reported on opening, so the hub can refresh its list for free. */
  models: AcpModel[]
}

/**
 * One turn with an ACP agent over a process's stdin/stdout: initialize, load or start the session,
 * prompt, and forward every update. Replayed history during `session/load` is not forwarded.
 */
export async function runAcpTurn(
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> },
  turn: AcpTurn,
  bridge: AcpBridge,
  /** Aborting it cancels the prompt (`session/cancel`); the turn then ends with `cancelled`. */
  signal?: AbortSignal,
): Promise<AcpTurnResult> {
  let replaying = false

  const gatewayCalls = new Set<string>()

  const app = new ClientApp()
    .onNotification("session/update", async ({ params }) => {
      if (replaying) return

      for (const event of eventsFromUpdate(params.update, gatewayCalls)) await bridge.event(event)
    })
    .onRequest("session/request_permission", async ({ params }) =>
      permissionResponse(params.options, await bridge.permission(permissionAsk(params))),
    )

  return app.connectWith(ndJsonStream(io.stdin, io.stdout), async (context) => {
    const init = await context.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    })

    // Agents that take a system prompt get the persona there (and again on load, so edits apply to
    // a resumed session); others get it prepended to the first prompt of a new session.
    const promptSlot = SystemPromptSlot.safeParse(init.agentCapabilities).success
    const systemPrompt = promptSlot
      ? { mode: "append" as const, content: [{ type: "text" as const, text: turn.persona }] }
      : undefined
    let sessionId: string | null = null
    let opened: unknown = null

    if (turn.resumeCursor && init.agentCapabilities?.loadSession) {
      replaying = true

      try {
        opened = await context.request("session/load", {
          sessionId: turn.resumeCursor,
          cwd: turn.cwd,
          mcpServers: turn.mcpServers,
          ...(systemPrompt ? { systemPrompt } : {}),
        })
        sessionId = turn.resumeCursor
      } catch {
        sessionId = null
      } finally {
        replaying = false
      }
    }

    const resumed = sessionId !== null

    if (sessionId === null) {
      const created = await context.request("session/new", {
        cwd: turn.cwd,
        mcpServers: turn.mcpServers,
        ...(systemPrompt ? { systemPrompt } : {}),
      })

      opened = created
      sessionId = created.sessionId
    }

    if (turn.mode) {
      // e.g. Claude Code's "default" (Manual): every change becomes a permission request → a card.
      await context
        .request("session/set_mode", { sessionId, modeId: turn.mode })
        .catch(() => undefined)
    }

    if (turn.model && turn.model !== "default") {
      const option = modelOption(opened)

      // Agents with a model selector take it as a config option; others take ACP's (unstable)
      // model switch. An agent with neither keeps its default model.
      await (
        option
          ? context.request("session/set_config_option", {
              sessionId,
              configId: option.id,
              value: turn.model,
            })
          : context.request("session/set_model", { sessionId, modelId: turn.model })
      ).catch(() => undefined)
    }

    const earlier = turn.transcript
      ? `\n\nEarlier in this conversation (your previous session was lost):\n${turn.transcript}`
      : ""
    const preamble = promptSlot ? earlier.trimStart() : `${turn.persona}${earlier}`
    const text = resumed || !preamble ? turn.text : `${preamble}\n\n${turn.text}`
    const cancel = () => {
      void context.notify("session/cancel", { sessionId }).catch(() => undefined)
    }

    signal?.addEventListener("abort", cancel, { once: true })

    if (signal?.aborted) cancel()

    const response = await context.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text }],
    })

    return {
      resumeCursor: sessionId,
      stopReason: response.stopReason,
      resumed,
      models: sessionModels(opened),
    }
  })
}

/** `agentCapabilities.sessionCapabilities.systemPrompt` (newer than the SDK's types). */
const SystemPromptSlot = z.object({
  sessionCapabilities: z.object({ systemPrompt: z.object({}).loose() }),
})

/** A model the CLI offers for this login, as `session/new` reports it. */
export interface AcpModel {
  id: string
  name: string
}

/** `session/new`'s `models` block (ACP's model selection, not yet in the stable types). */
const SessionModels = z.object({
  models: z
    .object({ availableModels: z.array(z.object({ modelId: z.string(), name: z.string() })) })
    .optional(),
})

/** A select option, possibly grouped (ACP `configOptions`). */
const ConfigValue = z.object({ value: z.string(), name: z.string() })
const ConfigOptions = z.object({
  configOptions: z.array(
    z.object({
      id: z.string(),
      category: z.string().nullish(),
      options: z
        .array(z.union([ConfigValue, z.object({ options: z.array(ConfigValue) })]))
        .nullish(),
    }),
  ),
})

/** The session's model selector in ACP `configOptions` (newer agents, e.g. Claude Code), if any. */
function modelOption(response: unknown) {
  return ConfigOptions.safeParse(response).data?.configOptions.find(
    (option) => option.category === "model" || option.id === "model",
  )
}

/**
 * The models a `session/new` or `session/load` response lists: the `models` block (Codex) or the
 * model selector in `configOptions` (Claude Code).
 */
function sessionModels(response: unknown): AcpModel[] {
  const listed = SessionModels.safeParse(response).data?.models?.availableModels ?? []

  if (listed.length > 0) return listed.map((model) => ({ id: model.modelId, name: model.name }))

  return (modelOption(response)?.options ?? [])
    .flatMap((entry) => ("value" in entry ? [entry] : entry.options))
    .map((entry) => ({ id: entry.value, name: entry.name }))
}

/** Asks an ACP agent which models this login can use: initialize, open a session, read `models`. */
export async function listAcpModels(
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> },
  cwd: string,
): Promise<AcpModel[]> {
  return new ClientApp().connectWith(ndJsonStream(io.stdin, io.stdout), async (context) => {
    await context.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    })

    return sessionModels(await context.request("session/new", { cwd, mcpServers: [] }))
  })
}
