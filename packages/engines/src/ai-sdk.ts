import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { isError, isString } from "@kriyabot/shared/guards"
import { streamText } from "ai"

import { languageModelFor } from "./api-models"
import type { EngineProfile } from "./catalog"
import type { EngineDeps, EngineRequest } from "./engine"

function messageOf(error: unknown): string {
  if (isError(error)) return error.message

  return isString(error) ? error : "The model failed without a message"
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

  const result = streamText({
    model,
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
