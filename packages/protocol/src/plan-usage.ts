import { z } from "zod"

/** One usage window of a subscription plan: the 5-hour session, the week, a model's week. */
export const PlanWindow = z.object({
  /** `5h`, `Weekly`, or a model's weekly window (`Opus`, `Sonnet`). */
  label: z.string(),
  /** How much of the window is used, 0–100. */
  usedPercent: z.number().min(0).max(100),
  /** When it resets (epoch ms), if the vendor says. */
  resetsAt: z.number().nullable(),
})

export type PlanWindow = z.infer<typeof PlanWindow>

/** A plan fact that is not a window: Claude's extra usage spend, Codex's credit balance. */
export const PlanLine = z.object({ label: z.string(), value: z.string() })

export type PlanLine = z.infer<typeof PlanLine>

/**
 * A CLI engine's plan usage, read with the user's sealed sign-in: `ok` with its windows, `signed-out`
 * (no sign-in in Kriya), `stale` (the sign-in needs a turn or a fresh sign-in to renew), or `error`.
 */
export const PlanUsage = z.object({
  engineId: z.enum(["claude-code", "codex"]),
  status: z.enum(["ok", "signed-out", "stale", "error"]),
  /** The plan's name when the vendor says (`max`, `pro`, `plus`). */
  plan: z.string().nullable(),
  windows: z.array(PlanWindow),
  lines: z.array(PlanLine),
  /** When this was read (epoch ms). */
  checkedAt: z.number(),
})

export type PlanUsage = z.infer<typeof PlanUsage>
