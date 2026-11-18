import { engineById } from "@vex/core/engines/catalog"
import { splitEffort } from "@vex/core/engines/effort"

/**
 * What a chat says when its bot is pointed at a Workers AI model the catalog marks as not calling
 * tools. A settings problem, not the provider's answer: the words are fixed and the model's name
 * only goes in when it is a well-formed Workers AI id, so a stored string cannot write the copy.
 */
export function modelUnsupported(model: string): string {
  const label = /^@cf\/[\w.-]+\/[\w.-]+$/.test(model) ? model.slice("@cf/".length) : null

  return label
    ? `This bot is set to ${label}, a Workers AI model that cannot use tools, so a turn would answer with its raw template text. Choose another model for this bot.`
    : "This bot's Workers AI model cannot use tools, so a turn would answer with its raw template text. Choose another model for this bot."
}

/** How long a turn waits on the hub before deciding a model is fine (unknown lets it run). */
export const MODEL_CHECK_MS = 1_500

/** Identifies one engine and model pair, for the set of choices a turn may not dispatch. */
export const choiceKey = (choice: { engineId: string; model: string }) =>
  `${choice.engineId}\u0000${choice.model}`

/**
 * The Workers AI choices this turn may not dispatch. A hub that cannot answer in time, or that
 * does not know the model, marks nothing: only a positive no refuses a choice.
 */
export async function unsupportedModels(
  hub: { workersModelSupported: (input: { model: string }) => Promise<boolean | null> },
  choices: readonly { engineId: string; model: string }[],
): Promise<Set<string>> {
  const refused = new Set<string>()
  const timeouts: ReturnType<typeof setTimeout>[] = []

  try {
    await Promise.all(
      choices.map(async (choice) => {
        if (engineById(choice.engineId)?.keyProvider !== null) return

        const answer = await Promise.race([
          hub.workersModelSupported({ model: splitEffort(choice.model).model }).catch(() => null),
          new Promise<null>((resolve) => {
            timeouts.push(setTimeout(() => resolve(null), MODEL_CHECK_MS))
          }),
        ])

        if (answer === false) refused.add(choiceKey(choice))
      }),
    )
  } finally {
    for (const timer of timeouts) clearTimeout(timer)
  }

  return refused
}
