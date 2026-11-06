import type { EngineEvent } from "@kriyabot/protocol/engine-event"

import type { EngineProfile } from "./catalog"
import type { EngineDeps, EngineRequest, EngineStream } from "./engine"
import { streamWorkersAi } from "./workers-ai"

async function* unavailable(message: string): AsyncGenerator<EngineEvent> {
  yield { type: "error", message }
}

/** Picks the driver for an engine profile. Drivers are chosen by `protocol`, never by engine id. */
export function runEngine(
  profile: EngineProfile,
  deps: EngineDeps,
  request: EngineRequest,
): EngineStream {
  if (profile.protocol === "ai-sdk") return streamWorkersAi(deps, request)

  return unavailable(`${profile.label} runs on the sandbox runner, which arrives in phase 3`)
}
