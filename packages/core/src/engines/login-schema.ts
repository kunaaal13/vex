import { z } from "zod"

export const CLAUDE_HOSTED_LOGIN_PAUSED =
  "Hosted Claude plan sign-in is paused. Add an Anthropic API key to use Claude in Vex."

/** Where a user's in-sandbox CLI sign-in stands. The login file itself never leaves the server. */
export const EngineLoginStatus = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none") }),
  z.object({ state: z.literal("pending") }),
  z.object({ state: z.literal("done") }),
  z.object({ state: z.literal("failed"), error: z.string() }),
])

export type EngineLoginStatus = z.infer<typeof EngineLoginStatus>

/** Engines whose CLI sign-in Vex drives in the sandbox. */
export const LoginEngineId = z.enum(["codex", "claude-code"])

export type LoginEngineId = z.infer<typeof LoginEngineId>

export const EngineLoginInput = z.object({ engineId: LoginEngineId })

export type EngineLoginInput = z.infer<typeof EngineLoginInput>
/** The one-time code a paste-back sign-in (Claude) shows the user after they approve. */
export const SubmitEngineLoginInput = z.object({
  engineId: LoginEngineId,
  code: z.string().trim().min(4).max(500),
})

export type SubmitEngineLoginInput = z.infer<typeof SubmitEngineLoginInput>
