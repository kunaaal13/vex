import { orbQuestions } from "@vex/core/engines/jev-questions"
import { OrbFamily, OrbFinish, OrbTint, OrbVariant } from "@vex/core/protocol/bot-avatars"
import { z } from "zod"

import { systemOne } from "./typesafe-client"

/** The four orb traits Jev picks from a bot's name and role. */
export interface OrbChoice {
  family: OrbFamily
  finish: OrbFinish
  variant: OrbVariant
  tint: OrbTint
}

const MAX_ROLE_LENGTH = 2000

const OrbAnswers = z.object({
  family: z.object({ type: z.literal("choice"), choice: OrbFamily }),
  finish: z.object({ type: z.literal("choice"), choice: OrbFinish }),
  variant: z.object({ type: z.literal("choice"), choice: OrbVariant }),
  tint: z.object({ type: z.literal("choice"), choice: OrbTint }),
  fits: z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) }),
})

/** Ask Jev which orb fits a bot; null when no offered style fits. */
export async function chooseOrb(
  apiKey: string,
  name: string,
  role: string,
  log?: (line: string) => void,
  budgetMs?: number,
): Promise<OrbChoice | null> {
  const answers = await systemOne({
    apiKey,
    state: {
      name,
      role: role.length <= MAX_ROLE_LENGTH ? role : role.slice(0, MAX_ROLE_LENGTH),
    },
    questions: orbQuestions(),
    schema: OrbAnswers,
    ...(log ? { log } : {}),
    ...(budgetMs === undefined ? {} : { budgetMs }),
  })

  if (answers.fits.noul < 0.5) return null

  return {
    family: answers.family.choice,
    finish: answers.finish.choice,
    variant: answers.variant.choice,
    tint: answers.tint.choice,
  }
}
