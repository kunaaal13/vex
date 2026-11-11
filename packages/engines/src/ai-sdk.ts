import type { JSONSchema7 } from "@ai-sdk/provider"
import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { isError, isString } from "@kriyabot/shared/guards"
import { dynamicTool, isStepCount, jsonSchema, streamText, type ToolSet } from "ai"

import { languageModelFor } from "./api-models"
import { modelMessages } from "./attachment-parts"
import type { EngineProfile } from "./catalog"
import { effortOptions, splitEffort } from "./effort"
import { type EngineDeps, type EngineRequest, MAX_STEPS } from "./engine"
import { turnBudget } from "./turn-budget"

function messageOf(error: unknown): string {
  if (isError(error)) return error.message

  return isString(error) ? error : "The model failed without a message"
}

/**
 * Tool rows → AI SDK tools. Each `execute` hands the call to `runTool`, which logs it, applies
 * the rules (possibly waiting on an approval card) and runs it; failures reach the model as text.
 */
function toolSet(request: EngineRequest): ToolSet | undefined {
  const { tools, runTool } = request

  if (!tools?.length || !runTool) return undefined

  return Object.fromEntries(
    tools.map((def) => [
      def.name,
      dynamicTool({
        description: def.description,
        inputSchema: jsonSchema(def.inputSchema as JSONSchema7),
        execute: async (input, { toolCallId }) => {
          const outcome = await runTool({ callId: toolCallId, name: def.name, input })

          return outcome.ok ? outcome.output : `Tool failed: ${outcome.output}`
        },
      }),
    ]),
  )
}

/** The provider option for the bot's effort level (`model[level]`), when it has one. */
function withEffort(profile: EngineProfile, model: string) {
  const providerOptions = effortOptions(profile.keyProvider, splitEffort(model).effort)

  return providerOptions ? { providerOptions } : {}
}

/** Any API engine through AI SDK `streamText`, mapped onto `EngineEvent`s. */
export async function* streamAiSdk(
  profile: EngineProfile,
  deps: EngineDeps,
  request: EngineRequest,
): AsyncGenerator<EngineEvent> {
  let model: ReturnType<typeof languageModelFor>

  try {
    model = languageModelFor(profile, deps, request)
  } catch (error) {
    yield { type: "error", message: messageOf(error) }

    return
  }

  const tools = toolSet(request)
  const system = request.input.system
  const startedAt = Date.now()
  let lastTextAt: number | null = null

  // Before each step of a watched turn: a nudge for an update, then to wrap up, then tools off.
  const prepareStep = () => {
    const step = turnBudget(Date.now(), startedAt, lastTextAt)

    if (!step) return { instructions: system }

    return {
      instructions: `${system}\n\n${step.note}`,
      ...(step.toolsOff ? { toolChoice: "none" as const } : {}),
    }
  }

  const result = streamText({
    model,
    system,
    messages: modelMessages(request.input, request.attachments ?? new Map()),
    ...(tools ? { tools, stopWhen: isStepCount(MAX_STEPS) } : {}),
    ...(tools && request.budget ? { prepareStep } : {}),
    ...(request.signal ? { abortSignal: request.signal } : {}),
    ...withEffort(profile, request.model),
  })

  // The last step's tokens: what the next request carries, so how full the context is.
  let contextTokens: number | undefined

  for await (const part of result.stream) {
    switch (part.type) {
      case "text-delta": {
        if (part.text) {
          lastTextAt = Date.now()
          yield { type: "text", delta: part.text }
        }

        break
      }

      case "reasoning-delta": {
        if (part.text) yield { type: "reasoning", delta: part.text }

        break
      }

      case "finish-step": {
        contextTokens = (part.usage.inputTokens ?? 0) + (part.usage.outputTokens ?? 0)

        break
      }

      case "finish": {
        yield {
          type: "usage",
          inputTokens: part.totalUsage.inputTokens ?? 0,
          outputTokens: part.totalUsage.outputTokens ?? 0,
          ...(contextTokens ? { contextTokens } : {}),
        }

        yield { type: "done" }

        return
      }

      case "error": {
        yield { type: "error", message: messageOf(part.error) }

        return
      }

      case "abort": {
        yield { type: "error", message: part.reason ?? "The turn was stopped" }

        return
      }

      default: {
        break
      }
    }
  }
}
