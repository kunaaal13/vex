import type { JSONSchema7 } from "@ai-sdk/provider"
import { modelMessages } from "@vex/core/engines/attachment-parts"
import type { EngineProfile } from "@vex/core/engines/catalog"
import { effortOptions, splitEffort } from "@vex/core/engines/effort"
import { type EngineRequest, MAX_STEPS } from "@vex/core/engines/engine"
import type { EngineEvent, UsageEvent } from "@vex/core/engines/events"
import { turnBudget } from "@vex/core/engines/turn-budget"
import { isError, isString } from "@vex/core/utils/guards"
import { toJsonValue } from "@vex/core/utils/json"
import {
  dynamicTool,
  isStepCount,
  jsonSchema,
  type PrepareStepResult,
  streamText,
  type ToolSet,
} from "ai"
import type { z } from "zod"

import { languageModelFor } from "./api-models"
import type { EngineDeps } from "./engine-deps"

function messageOf(cause: unknown): string {
  if (isError(cause)) return cause.message

  return isString(cause) ? cause : "The model failed without a message"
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
        // SAFETY: a tool row's inputSchema is a JSON Schema object (built-ins are written as one,
        // MCP servers send one per the MCP spec); jsonSchema only hands it to the provider.
        inputSchema: jsonSchema(def.inputSchema as JSONSchema7),
        execute: async (input, { toolCallId }) => {
          const outcome = await runTool({
            callId: toolCallId,
            name: def.name,
            input: toJsonValue(input),
          })

          return outcome.ok ? outcome.output : `Tool failed: ${outcome.output}`
        },
      }),
    ]),
  )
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
  } catch (cause) {
    yield { type: "error", message: messageOf(cause) }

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

    const prepared: PrepareStepResult<ToolSet> = { instructions: `${system}\n\n${step.note}` }

    if (step.toolsOff) prepared.toolChoice = "none"

    return prepared
  }

  const options: Parameters<typeof streamText<ToolSet>>[0] = {
    model,
    system,
    messages: modelMessages(request.input, request.attachments ?? new Map()),
  }

  if (tools) {
    options.tools = tools
    options.stopWhen = isStepCount(MAX_STEPS)

    if (request.budget) options.prepareStep = prepareStep
  }

  if (request.signal) options.abortSignal = request.signal

  // The provider option for the bot's effort level (`model[level]`), when it has one.
  const providerOptions = effortOptions(profile.keyProvider, splitEffort(request.model).effort)

  if (providerOptions) options.providerOptions = providerOptions

  // A provider's error text is returned as a stream event below and never logged: an endpoint the
  // user chose writes that text, so it is not something to print.
  options.onError = () => undefined

  const result = streamText(options)

  // The last step's tokens: what the next request carries, so how full the context is.
  let contextTokens: number | undefined
  // Completed steps' reported tokens, kept for a turn that ends before `finish`.
  let reportedInput = 0
  let reportedOutput = 0

  // `finish` is the only authoritative total; a stopped turn can only report what steps reported.
  const stoppedUsage = (): z.infer<typeof UsageEvent> | undefined => {
    if (reportedInput === 0 && reportedOutput === 0) return undefined

    const usage: z.infer<typeof UsageEvent> = {
      type: "usage",
      inputTokens: reportedInput,
      outputTokens: reportedOutput,
    }

    if (contextTokens) usage.contextTokens = contextTokens

    return usage
  }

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
        const stepInput = part.usage.inputTokens ?? 0
        const stepOutput = part.usage.outputTokens ?? 0

        reportedInput += stepInput
        reportedOutput += stepOutput
        contextTokens = stepInput + stepOutput

        break
      }

      case "finish": {
        const usage: z.infer<typeof UsageEvent> = {
          type: "usage",
          inputTokens: part.totalUsage.inputTokens ?? 0,
          outputTokens: part.totalUsage.outputTokens ?? 0,
        }

        if (contextTokens) usage.contextTokens = contextTokens

        yield usage

        if (
          part.finishReason === "length" ||
          part.finishReason === "interrupted" ||
          part.finishReason === "tool-calls" ||
          part.finishReason === "error"
        ) {
          yield {
            type: "error",
            message:
              "The model stopped before finishing its reply. Send another message to continue.",
          }

          return
        }

        if (part.finishReason === "content-filter") {
          yield {
            type: "error",
            message: "The model could not finish this reply because its content filter stopped it.",
          }

          return
        }

        yield { type: "done" }

        return
      }

      case "error": {
        const usage = stoppedUsage()

        if (usage) yield usage

        yield { type: "error", message: messageOf(part.error) }

        return
      }

      case "abort": {
        const usage = stoppedUsage()

        if (usage) yield usage

        yield { type: "error", message: part.reason ?? "The turn was stopped" }

        return
      }

      default: {
        break
      }
    }
  }
}
