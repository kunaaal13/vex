import type { EngineProfile } from "@vex/core/engines/catalog"
import type { EngineRequest, EngineStream } from "@vex/core/engines/engine"
import type { EngineEvent } from "@vex/core/protocol/engine-event"

import { streamAiSdk } from "./ai-sdk"
import type { EngineDeps } from "./engine-deps"

async function* unavailable(message: string): AsyncGenerator<EngineEvent> {
  yield { type: "error", message }
}

/** Picks the driver for an engine profile. Drivers are chosen by `protocol`, never by engine id. */
export function runEngine(
  profile: EngineProfile,
  deps: EngineDeps,
  request: EngineRequest,
): EngineStream {
  if (profile.protocol === "ai-sdk") return streamAiSdk(profile, deps, request)

  return unavailable(`${profile.label} runs on the sandbox runner, which arrives in phase 3`)
}
