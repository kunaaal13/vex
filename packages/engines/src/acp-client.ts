import { ClientApp, type McpServer, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk"
import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { errorMessage } from "@kriyabot/shared/errors"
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
    .onRequest("session/request_permission", async ({ params }) => {
      // The CLI's own approval for a Kriya tool (Codex in read-only mode asks before MCP calls,
      // untitled): the gateway applies Kriya's rules and card to that call, so this one is allowed.
      if (gatewayCalls.has(params.toolCall.toolCallId)) {
        return permissionResponse(params.options, true)
      }

      return permissionResponse(params.options, await bridge.permission(permissionAsk(params)))
    })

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
      const modeId = turn.mode

      // e.g. Claude Code's "default" (Manual): every change becomes a permission request → a card.
      // The mode is what keeps the CLI asking, so a session that refuses it never gets a prompt.
      await context.request("session/set_mode", { sessionId, modeId }).catch((cause: unknown) => {
        throw new Error(
          `The CLI would not switch to its ${modeId} permission mode, so this turn did not run: ${errorMessage(cause, "no reason given")}`,
        )
      })
    }

    if (turn.model && turn.model !== "default") {
      const option = modelOption(opened)

      // Codex lists `model[level]` ids itself; for a config-option agent (Claude Code) the level
      // is Kriya's suffix, set through the agent's effort option after the model.
      const leveled = option ? LEVELED.exec(turn.model) : null
      const model = leveled?.[1] ?? turn.model

      // Agents with a model selector take it as a config option; others take ACP's (unstable)
      // model switch. An agent with neither keeps its default model.
      await (
        option
          ? context.request("session/set_config_option", {
              sessionId,
              configId: option.id,
              value: model,
            })
          : context.request("session/set_model", { sessionId, modelId: model })
      ).catch(() => undefined)

      if (leveled?.[2]) {
        await context
          .request("session/set_config_option", {
            sessionId,
            configId: EFFORT_OPTION,
            value: leveled[2],
          })
          .catch(() => undefined)
      }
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

type ConfigValueType = z.infer<typeof ConfigValue>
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

/** `opus[high]` → model `opus`, level `high` (the picker's id for a model at an effort level). */
const LEVELED = /^(.+)\[([^\]]+)\]$/

/**
 * Extra environment for the adapter process of one turn. Codex reopens a resumed thread with its
 * configured model before Kriya can switch it, and warns in the reply when that differs from the
 * model the thread was recorded with; `CODEX_CONFIG` (JSON, read by codex-acp) starts it on the
 * bot's model and effort instead. Empty for other engines and for the CLI's own default.
 */
export function turnLaunchEnv(engineId: string, model: string): Record<string, string> {
  if (engineId !== "codex" || model === "default") return {}

  const leveled = LEVELED.exec(model)
  const config = leveled ? { model: leveled[1], model_reasoning_effort: leveled[2] } : { model }

  return { CODEX_CONFIG: JSON.stringify(config) }
}

/** Claude Code's effort selector in `configOptions`. */
const EFFORT_OPTION = "effort"

/** The effort levels a config-option response offers for the current model ("default" left out). */
function effortLevels(response: unknown): ConfigValueType[] {
  const option = ConfigOptions.safeParse(response).data?.configOptions.find(
    (candidate) => candidate.id === EFFORT_OPTION || candidate.category === "thought_level",
  )

  return (option?.options ?? [])
    .flatMap((entry) => ("value" in entry ? [entry] : entry.options))
    .filter((entry) => entry.value !== "default")
}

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

    const created = await context.request("session/new", { cwd, mcpServers: [] })
    const models = sessionModels(created)
    const option = modelOption(created)

    if (!option) return models

    // A config-option agent (Claude Code) lists effort per model: select each to read its levels,
    // and list it once per level as `model[level]`, the shape Codex uses, so one picker serves both.
    const leveled: AcpModel[] = []

    for (const model of models) {
      const selected = await context
        .request("session/set_config_option", {
          sessionId: created.sessionId,
          configId: option.id,
          value: model.id,
        })
        .catch(() => null)

      const levels = effortLevels(selected)

      if (levels.length === 0) leveled.push(model)

      for (const level of levels) {
        leveled.push({ id: `${model.id}[${level.value}]`, name: `${model.name} (${level.name})` })
      }
    }

    return leveled
  })
}
