import type { Bot } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine, type RunnerSummary } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { PICKER_ENGINES } from "@/shared/lib/picker-engines"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { type ModelChoice, ModelPicker } from "@/shared/ui/model-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

/** The "Runs on" value for the cloud sandbox (runner ids are random base64url, never this). */
const SANDBOX = "sandbox"

/** Engine and model for one bot. Models come live from the provider (or the CLI) via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [engineId, setEngineId] = useState(bot.engineId)
  const [model, setModel] = useState(bot.model)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [runnerId, setRunnerId] = useState(bot.runnerId)
  const [runners, setRunners] = useState<RunnerSummary[]>([])
  const onRunner = RunnerEngine.safeParse(engineId).success
  const loadModels = useCallback((id: string) => actions.listModels(id), [actions])

  useEffect(() => {
    void actions.listRunners().then(setRunners)
  }, [actions])

  function onPick(choice: ModelChoice) {
    setEngineId(choice.engineId)
    setModel(choice.model)
  }

  async function onSave() {
    setError(null)

    try {
      await actions.updateBot({
        botId: bot.id,
        engineId,
        model,
        runnerId: onRunner ? runnerId : null,
      })
      setSaved(true)
    } catch (cause) {
      setError(errorMessage(cause, "Could not save"))
    }
  }

  const dirty =
    engineId !== bot.engineId ||
    model !== bot.model ||
    (onRunner ? runnerId : null) !== bot.runnerId

  const runnerItems = [
    { value: SANDBOX, label: "Cloud sandbox" },
    ...runners.map((runner) => ({ value: runner.id, label: runnerLabel(runner) })),
  ]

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
          loadModels={loadModels}
        />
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

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-center justify-end gap-3">
        {saved && !dirty ? <span className="text-xs text-muted-foreground">Saved</span> : null}
        <Button disabled={!model || !dirty} onClick={() => void onSave()}>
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
