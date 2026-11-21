import {
  ClientApp,
  type LoadSessionRequest,
  type LoadSessionResponse,
  type McpServer,
  type NewSessionRequest,
  type NewSessionResponse,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ResumeSessionResponse,
} from "@agentclientprotocol/sdk"
import {
  eventsFromUpdate,
  isSessionGone,
  type PermissionAsk,
  permissionAsk,
  permissionResponse,
  updateState,
} from "@vex/core/engines/acp-events"
import {
  ALREADY_RAN,
  type DeliveryLog,
  promptInHistory,
  ReplayedPrompts,
  UNSURE_RAN,
} from "@vex/core/engines/delivery"
import type { EngineEvent } from "@vex/core/engines/events"
import { errorMessage } from "@vex/core/utils/errors"
import { isDefined } from "@vex/core/utils/guards"
import { z } from "zod"

/** How long reopening a chat's session (`session/load` or `session/resume`) may take. */
export const SESSION_OPEN_TIMEOUT_MS = 90_000

/**
 * After Stop, how long the CLI gets to end its turn on `session/cancel` before the turn fails
 * and the caller ends the process.
 */
export const CANCEL_GRACE_MS = 15_000

/** How long each request before the prompt (initialize, opening a session, mode, model) may take. */
export const SETUP_REQUEST_TIMEOUT_MS = 90_000

/** Why a turn stopped before its prompt went out. */
export const STOPPED_BEFORE_PROMPT = "The turn was stopped before it started."

/** Rejects with `message` once `ms` pass. */
function timeout(ms: number, message: string): Promise<never> {
  return new Promise((_resolve, reject) => {
    setTimeout(() => reject(new Error(message)), ms)
  })
}

/**
 * `work`, or a rejection with `message` if it takes longer than `ms`, or with
 * {@link STOPPED_BEFORE_PROMPT} once `signal` aborts. The timer and the listener are removed
 * however it ends.
 */
async function within<T>(
  work: Promise<T>,
  ms: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)

    if (!signal) return

    onAbort = () => reject(new Error(STOPPED_BEFORE_PROMPT))

    if (signal.aborted) onAbort()
    else signal.addEventListener("abort", onAbort, { once: true })
  })

  try {
    return await Promise.race([work, late])
  } finally {
    if (isDefined(timer)) clearTimeout(timer)

    if (onAbort) signal?.removeEventListener("abort", onAbort)
  }
}

/** A promise that resolves once `signal` aborts (never, without one), and how to stop listening. */
interface AbortWait {
  promise: Promise<void>
  dispose: () => void
}

/** The `dispose` of a wait that never listened. */
function stopNothing(): void {}

/** Waits for `signal` to abort; `dispose` removes the listener once the wait no longer matters. */
function abortWait(signal: AbortSignal | undefined): AbortWait {
  let dispose = stopNothing

  const promise = new Promise<void>((resolve) => {
    if (!signal) return

    if (signal.aborted) {
      resolve()

      return
    }

    const onAbort = () => resolve()

    signal.addEventListener("abort", onAbort, { once: true })
    dispose = () => signal.removeEventListener("abort", onAbort)
  })

  return { promise, dispose }
}

/**
 * How a steer went: `injected` into the running turn; `idle` when no turn was running (the CLI
 * had just finished); `unsupported` when the CLI cannot steer; `failed` when it refused. Every
 * outcome but `injected` leaves the message for the caller to send as the next turn.
 */
export type SteerOutcome = "injected" | "idle" | "unsupported" | "failed"

/** ACP's steering extension (claude-agent-acp, codex-acp): a message into the running turn. */
const STEER_METHOD = "_session/steering"

/** The CLI advertises the extension in `initialize`'s top-level `_meta`. */
const SteeringSupport = z.object({
  _meta: z.object({ steering: z.object({ supported: z.literal(true) }) }),
})

const SteerResponse = z.object({ outcome: z.string() })

/**
 * A handle on one turn for steering it from outside: the caller makes it, passes it to
 * `runAcpTurn`, and calls `steer` while the turn runs. Before the prompt is sent and after it
 * ends, `steer` answers `idle`.
 */
export class TurnSteer {
  #send: ((text: string) => Promise<SteerOutcome>) | null = null

  /** Sends `text` into the running turn, if the CLI allows it. */
  steer(text: string): Promise<SteerOutcome> {
    return this.#send ? this.#send(text) : Promise.resolve("idle")
  }

  /** Set by `runAcpTurn` while its prompt runs; null otherwise. */
  bind(send: ((text: string) => Promise<SteerOutcome>) | null): void {
    this.#send = send
  }
}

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
  /** MCP servers the CLI gets this turn: Vex's own gateway, with a turn token. */
  mcpServers: McpServer[]
  /**
   * The Vex tools the gateway in `mcpServers` serves this turn. Only a call naming one of them is
   * hidden and answered for the gateway; absent, any call with the gateway prefix is.
   */
  gatewayTools?: readonly string[] | undefined
  /** The chat this turn belongs to, so checkpoints diff the chat as a whole; absent: no checkpoints. */
  chat?: string | undefined
  /** The turn's id in its chat: its before-capture is kept so its changes can be reverted. */
  chatTurn?: number | undefined
  /**
   * `text` is one of the CLI's own slash commands. It goes as the whole prompt, with no persona or
   * transcript before it, since the CLI only runs a command that comes first.
   */
  command?: boolean | undefined
  /**
   * Names this delivery of the user's message (`deliveryIdOf`). With a `DeliveryLog`, a delivery
   * already prompted once (the executor restarted) runs again only if the session shows it never
   * arrived.
   */
  deliveryId?: string | undefined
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
 * prompt, and forward every update. Replayed history during `session/load` is not forwarded; its
 * user prompts are read to tell whether a redelivered turn already ran (`deliveries`).
 */
export async function runAcpTurn(
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> },
  turn: AcpTurn,
  bridge: AcpBridge,
  /** Aborting it cancels the prompt (`session/cancel`); the turn then ends with `cancelled`. */
  signal?: AbortSignal,
  /** Lets the caller steer the turn while its prompt runs. */
  steering?: TurnSteer,
  /** Where the executor records prompted deliveries; without it every turn runs as sent. */
  deliveries?: DeliveryLog,
): Promise<AcpTurnResult> {
  let replaying = false
  const updates = updateState(turn.gatewayTools ?? null)
  const replayed = new ReplayedPrompts()

  const app = new ClientApp()
    .onNotification("session/update", async ({ params }) => {
      const { update } = params

      if (replaying) {
        const chunk =
          update.sessionUpdate === "user_message_chunk" && update.content.type === "text"
            ? update.content.text
            : null

        replayed.add(update.sessionUpdate, chunk)
      }

      // The command list is the session's now, not history: it passes even during a replay.
      if (replaying && update.sessionUpdate !== "available_commands_update") return

      for (const event of eventsFromUpdate(params.update, updates, turn.cwd))
        await bridge.event(event)
    })
    .onRequest("session/request_permission", async ({ params }) => {
      // The CLI's own approval for a Vex tool (Codex in read-only mode asks before MCP calls,
      // untitled): the gateway applies Vex's rules and card to that call, so this one is allowed.
      if (updates.hidden.has(params.toolCall.toolCallId)) {
        return permissionResponse(params.options, true)
      }

      // Stop answers a waiting ask with `cancelled`, as ACP asks of a client cancelling a turn.
      const stopped = abortWait(signal)
      const answer = await Promise.race([
        bridge.permission(permissionAsk(params, turn.cwd)),
        stopped.promise.then(() => null),
      ]).finally(stopped.dispose)

      if (answer === null) return { outcome: { outcome: "cancelled" as const } }

      return permissionResponse(params.options, answer)
    })

  return app.connectWith(ndJsonStream(io.stdin, io.stdout), async (context) => {
    /** A request before the prompt: bounded in time, and given up on as soon as Stop comes. */
    const setup = <T>(work: Promise<T>, message: string) =>
      within(work, SETUP_REQUEST_TIMEOUT_MS, message, signal)

    const init = await setup(
      context.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      }),
      "The CLI took too long to start. Try again.",
    )

    // Agents that take a system prompt get the persona there (and again on load, so edits apply to
    // a resumed session); others get it prepended to the first prompt of a new session.
    const promptSlot = SystemPromptSlot.safeParse(init.agentCapabilities).success

    const systemPrompt: SessionSystemPrompt | undefined = promptSlot
      ? { mode: "append", content: [{ type: "text", text: turn.persona }] }
      : undefined

    let sessionId: string | null = null
    let opened: LoadSessionResponse | ResumeSessionResponse | NewSessionResponse | null = null

    // Reopen the chat's session: `load` when offered (it takes the persona again), else
    // `resume`. Only a session the CLI no longer has falls back to a new one with the transcript;
    // a timeout or any other failure fails the turn, so a blip never costs the chat's context.
    const canLoad = Boolean(init.agentCapabilities?.loadSession)
    const canResume = Boolean(init.agentCapabilities?.sessionCapabilities?.resume)

    // This delivery's prompt went out before (the executor restarted mid-turn): only a session
    // whose history can be read back says whether it got there.
    const redelivered =
      turn.deliveryId && deliveries ? await deliveries.prompted(turn.deliveryId) : false

    if (redelivered && !(turn.resumeCursor && canLoad)) throw new Error(UNSURE_RAN)

    if (turn.resumeCursor && (canLoad || canResume)) {
      replaying = true

      try {
        const load: WithSystemPrompt<LoadSessionRequest> = {
          sessionId: turn.resumeCursor,
          cwd: turn.cwd,
          mcpServers: turn.mcpServers,
        }

        if (systemPrompt) load.systemPrompt = systemPrompt

        const reopening = canLoad
          ? context.request("session/load", load)
          : context.request("session/resume", {
              sessionId: turn.resumeCursor,
              cwd: turn.cwd,
              mcpServers: turn.mcpServers,
            })

        opened = await within(
          reopening,
          SESSION_OPEN_TIMEOUT_MS,
          "The CLI took too long to reopen this chat. Try again.",
          signal,
        )
        sessionId = turn.resumeCursor
      } catch (cause) {
        if (!isSessionGone(cause)) throw cause

        if (redelivered) throw new Error(UNSURE_RAN, { cause })

        sessionId = null
      } finally {
        replaying = false
      }
    }

    if (redelivered && promptInHistory(replayed.texts(), turn.text)) throw new Error(ALREADY_RAN)

    const resumed = sessionId !== null

    if (sessionId === null) {
      const create: WithSystemPrompt<NewSessionRequest> = {
        cwd: turn.cwd,
        mcpServers: turn.mcpServers,
      }

      if (systemPrompt) create.systemPrompt = systemPrompt

      const created = await setup(
        context.request("session/new", create),
        "The CLI took too long to start a session. Try again.",
      )

      opened = created
      sessionId = created.sessionId
    }

    if (turn.mode) {
      const modeId = turn.mode

      // e.g. Claude Code's "default" (Manual): every change becomes a permission request → a card.
      // The mode is what keeps the CLI asking, so a session that refuses it never gets a prompt.
      await setup(
        context.request("session/set_mode", { sessionId, modeId }).catch((cause: unknown) => {
          throw new Error(
            `The CLI would not switch to its ${modeId} permission mode, so this turn did not run: ${errorMessage(cause, "no reason given")}`,
          )
        }),
        "The CLI took too long to switch its permission mode. Try again.",
      )
    }

    if (turn.model && turn.model !== "default") {
      const option = modelOption(opened)

      // Codex lists `model[level]` ids itself; for a config-option agent (Claude Code) the level
      // is Vex's suffix, set through the agent's effort option after the model.
      const leveled = option ? LEVELED.exec(turn.model) : null
      const model = leveled?.[1] ?? turn.model

      // Agents with a model selector take it as a config option; others take ACP's (unstable)
      // model switch. An agent with neither keeps its default model.
      const selecting = (
        option
          ? context.request("session/set_config_option", {
              sessionId,
              configId: option.id,
              value: model,
            })
          : context.request("session/set_model", { sessionId, modelId: model })
      ).catch((cause: unknown) => {
        const models = SessionModels.safeParse(opened).data?.models
        const current = option?.currentValue ?? models?.currentModelId

        // Older agents may not expose model switching; Codex can start on the chosen model.
        if (current === model || (!option && !models)) return null

        throw new Error("The CLI could not select the requested model.", { cause })
      })
      const selected = await setup(selecting, "The CLI took too long to select the model.")

      if (leveled?.[2]) {
        const effort = effortOption(selected) ?? effortOption(opened)

        const choosing = context
          .request("session/set_config_option", {
            sessionId,
            configId: effort?.id ?? EFFORT_OPTION,
            value: leveled[2],
          })
          .catch((cause: unknown) => {
            if (!effort || effort.currentValue === leveled[2]) return

            throw new Error("The CLI could not select the requested effort.", { cause })
          })

        await setup(choosing, "The CLI took too long to select the effort.")
      }
    }

    const earlier = turn.transcript
      ? `\n\nEarlier in this conversation (your previous session was lost):\n${turn.transcript}`
      : ""

    const preamble = promptSlot ? earlier.trimStart() : `${turn.persona}${earlier}`
    const text = resumed || turn.command || !preamble ? turn.text : `${preamble}\n\n${turn.text}`

    const cancel = () => {
      void context.notify("session/cancel", { sessionId }).catch(() => undefined)
    }

    signal?.addEventListener("abort", cancel, { once: true })

    if (signal?.aborted) cancel()

    const stopped = abortWait(signal)

    try {
      if (turn.deliveryId && deliveries) await deliveries.markPrompted(turn.deliveryId)

      // A Stop during the recording above cancelled the session; do not start a new prompt.
      if (signal?.aborted) {
        return {
          resumeCursor: sessionId,
          stopReason: "cancelled",
          resumed,
          models: sessionModels(opened),
        }
      }

      const prompting = context.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text }],
      })

      const steerable = SteeringSupport.safeParse(init).success
      const steeringSession = sessionId

      // `promptRequired`: when the turn has just ended, the CLI must not start a new one itself; the
      // message then runs as the next turn here, with its own events and result.
      steering?.bind(async (steerText) => {
        if (!steerable) return "unsupported"

        const answer = await context
          .request(STEER_METHOD, {
            sessionId: steeringSession,
            prompt: [{ type: "text", text: steerText }],
            _meta: { steering: { idleBehavior: "promptRequired" } },
          })
          .catch(() => null)

        return steerOutcome(answer)
      })

      // After Stop the CLI gets a grace period to end its turn; then the turn fails and the caller
      // ends the process (and everything the CLI started).
      const giveUp = stopped.promise.then(async () =>
        timeout(CANCEL_GRACE_MS, "The CLI did not stop in time, so it was ended."),
      )

      const response = await Promise.race([prompting, giveUp]).finally(() => steering?.bind(null))

      return {
        resumeCursor: sessionId,
        stopReason: response.stopReason,
        resumed,
        models: sessionModels(opened),
      }
    } finally {
      // The turn is over: Stop no longer needs to cancel it or end its wait.
      signal?.removeEventListener("abort", cancel)
      stopped.dispose()
    }
  })
}

/** The steering extension's answer as a `SteerOutcome`. */
function steerOutcome(answer: unknown): SteerOutcome {
  const outcome = SteerResponse.safeParse(answer).data?.outcome

  if (outcome === "injected") return "injected"

  if (outcome === "promptRequired") return "idle"

  return "failed"
}

/** The persona an agent with a system-prompt slot appends to its own prompt. */
interface SessionSystemPrompt {
  mode: "append"
  content: { type: "text"; text: string }[]
}

/** A session-opening request with the system-prompt slot newer agents take (not in the SDK's types). */
type WithSystemPrompt<Request> = Request & { systemPrompt?: SessionSystemPrompt }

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
    .object({
      availableModels: z.array(z.object({ modelId: z.string(), name: z.string() })),
      currentModelId: z.string().optional(),
    })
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
      currentValue: z.string().optional(),
      options: z
        .array(z.union([ConfigValue, z.object({ options: z.array(ConfigValue) })]))
        .nullish(),
    }),
  ),
})

/** `opus[high]` → model `opus`, level `high` (the picker's id for a model at an effort level). */
const LEVELED = /^(.+)\[([^\]]+)\]$/

/** The variables {@link turnLaunchEnv} sets: Codex's starting config, as JSON, when it needs one. */
export type TurnLaunchEnv = { CODEX_CONFIG?: string }

/**
 * Extra environment for the adapter process of one turn. Codex reopens a resumed thread with its
 * configured model before Vex can switch it, and warns in the reply when that differs from the
 * model the thread was recorded with; `CODEX_CONFIG` (JSON, read by codex-acp) starts it on the
 * bot's model and effort instead. Empty for other engines and for the CLI's own default.
 */
export function turnLaunchEnv(engineId: string, model: string): TurnLaunchEnv {
  if (engineId !== "codex" || model === "default") return {}

  const leveled = LEVELED.exec(model)
  const config = leveled ? { model: leveled[1], model_reasoning_effort: leveled[2] } : { model }

  return { CODEX_CONFIG: JSON.stringify(config) }
}

/** Claude Code's effort selector in `configOptions`. */
const EFFORT_OPTION = "effort"

/** The effort levels a config-option response offers for the current model ("default" left out). */
function effortLevels(response: unknown): ConfigValueType[] {
  const option = effortOption(response)

  return (option?.options ?? [])
    .flatMap((entry) => ("value" in entry ? [entry] : entry.options))
    .filter((entry) => entry.value !== "default")
}

function effortOption(response: unknown) {
  return ConfigOptions.safeParse(response).data?.configOptions.find(
    (candidate) => candidate.id === EFFORT_OPTION || candidate.category === "thought_level",
  )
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
    await within(
      context.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      }),
      SETUP_REQUEST_TIMEOUT_MS,
      "The CLI took too long to start.",
    )

    const created = await within(
      context.request("session/new", { cwd, mcpServers: [] }),
      SETUP_REQUEST_TIMEOUT_MS,
      "The CLI took too long to start a session.",
    )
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
