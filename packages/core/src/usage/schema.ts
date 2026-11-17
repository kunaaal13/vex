import { z } from "zod"

/** The owner's change to one person's limits: a monthly turn cap (null = none), or turned off. */
export const SetPersonLimitInput = z.object({
  userId: z.string().min(1),
  turnsPerMonth: z.int().min(0).max(1_000_000).nullable().optional(),
  disabled: z.boolean().optional(),
})

/** Parsed changes to a person's account usage limits. */
export type SetPersonLimitInput = z.infer<typeof SetPersonLimitInput>

/** One person on the instance, as the People page and Vector's people tools see them. */
export interface Person {
  id: string
  name: string
  email: string
  role: "owner" | "admin" | "member" | null
  createdAt: number
  /** Monthly turn cap; null is none. */
  turnsPerMonth: number | null
  /** Turned off by the owner: no sign-in, no turns. */
  disabled: boolean
  /** This month (UTC). */
  turns: number
  inputTokens: number
  outputTokens: number
}
