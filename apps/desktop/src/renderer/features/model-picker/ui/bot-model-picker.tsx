import type { Bot } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine } from "@kriyabot/protocol/runner"

import { updateCachedBot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

import { PICKER_ENGINES } from "../model/picker-engines"
import { type ModelChoice, ModelPicker } from "./model-picker"

/** What the model pill saves: the bot's engine, model and where a CLI engine runs. */
type ModelUpdate = Pick<Bot, "engineId" | "model" | "runnerId"> & { botId: number }

/** The composer's model pill: picking saves the bot's engine and model straight away. */
export function BotModelPicker({ bot }: { bot: Bot }) {
  const { userId, actions } = useHubActions()

  // The pill shows the pick at once; a failed save puts the previous model back.
  const update = useActionMutation({
    mutationFn: (input: ModelUpdate) => actions.updateBot(input),
    scope: { id: `bot-model-${bot.id}` },
    optimistic: {
      queryKey: hubQueries.bots(userId).queryKey,
      update: (bots: Bot[] | undefined, { engineId, model, runnerId }) =>
        updateCachedBot(bots, bot.id, (item) => ({ ...item, engineId, model, runnerId })),
    },
    errorMessage: "Could not update model",
  })

  function onChange(choice: ModelChoice) {
    const onRunner = RunnerEngine.safeParse(choice.engineId).success

    update.mutate({
      botId: bot.id,
      engineId: choice.engineId,
      model: choice.model,
      runnerId: onRunner ? bot.runnerId : null,
    })
  }

  return (
    <ModelPicker
      compact
      engines={PICKER_ENGINES}
      engineId={bot.engineId}
      model={bot.model}
      onChange={onChange}
    />
  )
}
