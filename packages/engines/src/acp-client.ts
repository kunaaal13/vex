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
}

/**
 * One turn with an ACP agent over a process's stdin/stdout: initialize, load or start the session,
 * prompt, and forward every update. Replayed history during `session/load` is not forwarded.
 */
export async function runAcpTurn(
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> },
  turn: AcpTurn,
  bridge: AcpBridge,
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

    if (turn.resumeCursor && init.agentCapabilities?.loadSession) {
      replaying = true

      try {
        await context.request("session/load", {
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

    sessionId ??= (
      await context.request("session/new", {
        cwd: turn.cwd,
        mcpServers: turn.mcpServers,
        ...(systemPrompt ? { systemPrompt } : {}),
      })
    ).sessionId

    if (turn.model && turn.model !== "default") {
      // ACP's model switch (still marked unstable); a CLI without it keeps its default model.
      await context
        .request("session/set_model", { sessionId, modelId: turn.model })
        .catch(() => undefined)
    }

    const earlier = turn.transcript
      ? `\n\nEarlier in this conversation (your previous session was lost):\n${turn.transcript}`
      : ""
    const preamble = promptSlot ? earlier.trimStart() : `${turn.persona}${earlier}`
    const text = resumed || !preamble ? turn.text : `${preamble}\n\n${turn.text}`
    const response = await context.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text }],
    })

    return { resumeCursor: sessionId, stopReason: response.stopReason, resumed }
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

    const session = SessionModels.safeParse(
      await context.request("session/new", { cwd, mcpServers: [] }),
    )
    const models = session.success ? (session.data.models?.availableModels ?? []) : []

    return models.map((model) => ({ id: model.modelId, name: model.name }))
  })
}
