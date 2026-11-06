import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { isError, isString } from "@kriyabot/shared/guards"
import { streamText } from "ai"
import { createWorkersAI } from "workers-ai-provider"

import type { EngineDeps, EngineRequest } from "./engine"

function messageOf(error: unknown): string {
  if (isError(error)) return error.message

  return isString(error) ? error : "The model failed without a message"
}

/** Workers AI through AI Gateway, via AI SDK. Maps the SDK's stream parts onto `EngineEvent`s. */
export async function* streamWorkersAi(
  deps: EngineDeps,
  request: EngineRequest,
): AsyncGenerator<EngineEvent> {
  const workersAi = createWorkersAI({
    binding: deps.ai,
    ...(deps.gatewayId
      ? {
          gateway: {
            id: deps.gatewayId,
            ...(request.metadata ? { metadata: request.metadata } : {}),
          },
        }
      : {}),
  })

  const result = streamText({
    model: workersAi(request.model),
    system: request.input.system,
    messages: request.input.messages,
    ...(request.signal ? { abortSignal: request.signal } : {}),
  })

  for await (const part of result.stream) {
    switch (part.type) {
      case "text-delta": {
        if (part.text) yield { type: "text", delta: part.text }

        break
      }

      case "reasoning-delta": {
        if (part.text) yield { type: "reasoning", delta: part.text }

        break
      }

      case "finish": {
        yield {
          type: "usage",
          inputTokens: part.totalUsage.inputTokens ?? 0,
          outputTokens: part.totalUsage.outputTokens ?? 0,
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
