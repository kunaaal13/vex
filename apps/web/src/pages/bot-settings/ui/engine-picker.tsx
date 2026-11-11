import type { Bot } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine, type RunnerSummary } from "@kriyabot/protocol/runner"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import { type ModelChoice, ModelPicker, PICKER_ENGINES } from "@/features/model-picker"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

/** The "Runs on" value for the cloud sandbox (runner ids are random base64url, never this). */
const SANDBOX = "sandbox"

/** Engine and model for one bot. Models come live from the provider (or the CLI) via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { userId, actions } = useHubActions()
  const { data: runners = [] } = useQuery(hubQueries.runners(userId))
  const save = useActionMutation({
    mutationFn: actions.updateBot,
    successMessage: "Engine updated",
    errorMessage: "Could not update engine",
  })

  const [engineId, setEngineId] = useState(bot.engineId)
  const [model, setModel] = useState(bot.model)
  const [runnerId, setRunnerId] = useState(bot.runnerId)
  const [backgroundModel, setBackgroundModel] = useState(bot.backgroundModel)

  const saved = save.isSuccess
  const onRunner = RunnerEngine.safeParse(engineId).success
  const dirty =
    engineId !== bot.engineId ||
    model !== bot.model ||
    backgroundModel !== bot.backgroundModel ||
    (onRunner ? runnerId : null) !== bot.runnerId
  const runnerItems = [
    { value: SANDBOX, label: "Cloud sandbox" },
    ...runners.map((runner) => ({ value: runner.id, label: runnerLabel(runner) })),
  ]

  const sameEngine = PICKER_ENGINES.filter((engine) => engine.id === engineId)

  function onPick(choice: ModelChoice) {
    // A background model belongs to its engine; switching engine drops it.
    if (choice.engineId !== engineId) setBackgroundModel(null)

    setEngineId(choice.engineId)
    setModel(choice.model)
  }

  function onSave() {
    save.mutate({
      botId: bot.id,
      engineId,
      model,
      runnerId: onRunner ? runnerId : null,
      backgroundModel,
    })
  }

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor="engine-model">Engine and model</Label>
        <ModelPicker
          id="engine-model"
          engines={PICKER_ENGINES}
          engineId={engineId}
          model={model}
          onChange={onPick}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="engine-background-model">Background model</Label>
        <ModelPicker
          id="engine-background-model"
          engines={sameEngine}
          engineId={engineId}
          model={backgroundModel ?? model}
          onChange={(choice) => setBackgroundModel(choice.model === model ? null : choice.model)}
        />
        <p className="text-xs text-muted-foreground">
          {backgroundModel === null
            ? "Same as chats. Pick a cheaper model for routines, check-ins, webhooks and commitment checks."
            : "Routines, check-ins, webhooks and commitment checks run on this; chats keep the model above. "}
          {backgroundModel === null ? null : (
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => setBackgroundModel(null)}
            >
              Use the chat model
            </button>
          )}
        </p>
      </div>

      {onRunner ? (
        <div className="grid gap-2">
          <Label htmlFor="runs-on">Runs on</Label>
          <Select
            value={runnerId ?? SANDBOX}
            items={runnerItems}
            onValueChange={(next) => setRunnerId(next === SANDBOX ? null : next)}
          >
            <SelectTrigger id="runs-on" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SANDBOX}>Cloud sandbox</SelectItem>
              {runners.map((runner) => (
                <SelectItem key={runner.id} value={runner.id}>
                  {runnerLabel(runner)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            A runner uses your own computer&apos;s login and files.{" "}
            <Link to="/settings/runners" className="underline underline-offset-2">
              Manage runners
            </Link>
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-3">
        {saved && !dirty ? <span className="text-xs text-muted-foreground">Saved</span> : null}
        <Button disabled={!model || !dirty || save.isPending} onClick={() => onSave()}>
          Save engine
        </Button>
      </div>
    </div>
  )
}

/** A runner's name, marked when it needs an update or is offline. */
function runnerLabel(runner: RunnerSummary) {
  if (runner.outdated) return `${runner.name} (update needed)`

  return runner.online ? runner.name : `${runner.name} (offline)`
}
