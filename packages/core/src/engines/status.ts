import { z } from "zod"

import { PlanUsage } from "./plan-usage-schema"

/** An engine and one of its models: a bot's main brain or one of its fallbacks. */
export const EngineChoice = z.object({
  engineId: z.string().min(1).max(64),
  model: z.string().trim().min(1).max(200),
})

export type EngineChoice = z.infer<typeof EngineChoice>

/** The most fallbacks a bot keeps, tried in order after its main engine. */
export const MAX_FALLBACKS = 3

/** A bot's fallbacks, in the order they are tried. */
export const EngineFallbacks = z.array(EngineChoice).max(MAX_FALLBACKS)

/**
 * Why a turn left an engine: it hit a usage `limit`, ran out of `credits`, its sign-in or key was
 * refused (`signin`), or the provider failed (`provider`: overloaded, rate-limited or unreachable).
 */
export const EngineFailureReason = z.enum(["limit", "credits", "signin", "provider"])

export type EngineFailureReason = z.infer<typeof EngineFailureReason>

/** Why a turn did not run on an engine: a failure, or its plan window was already used up. */
export const EngineSwitchReason = z.enum([...EngineFailureReason.options, "window"])

export type EngineSwitchReason = z.infer<typeof EngineSwitchReason>

/**
 * A turn that failed on an engine, kept by the UserHub so every bot skips it until `until`.
 * `provider` failures hold for that model only; the others hold for the whole engine.
 */
export const EngineFailure = z.object({
  engineId: z.string(),
  model: z.string(),
  reason: EngineFailureReason,
  at: z.int(),
  until: z.int(),
})

export type EngineFailure = z.infer<typeof EngineFailure>

/** What a BotAgent tells the hub after a turn failed on an engine. */
export const NoteEngineFailureInput = EngineFailure

export type NoteEngineFailureInput = z.infer<typeof NoteEngineFailureInput>

/** Clears an engine's failures once a turn got through on it. */
export const ClearEngineFailuresInput = z.object({ engineId: z.string() })

export type ClearEngineFailuresInput = z.infer<typeof ClearEngineFailuresInput>

/**
 * One of the user's engines as bots see it (`engine_status`, the fallback's skip rules): whether
 * it is signed in or has a key in Vex, its plan windows when a subscription CLI reports them,
 * and the failures it is cooling down from.
 */
export const EngineStatus = z.object({
  engineId: z.string(),
  label: z.string(),
  kind: z.enum(["api", "cli"]),
  /** A key or sign-in is stored in Vex (always true for Workers AI). */
  signedIn: z.boolean(),
  /** Subscription CLIs only: the plan reading, at most ten minutes old. */
  plan: PlanUsage.nullable(),
  /** Failures still cooling down. */
  failures: z.array(EngineFailure),
})

export type EngineStatus = z.infer<typeof EngineStatus>
