import { useQuery } from "@tanstack/react-query"
import { Link, useRouteContext } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { EngineChoice } from "@vex/core/engines/status"
import { RunnerEngine, type RunnerSummary } from "@vex/core/protocol/runner"
import { useState } from "react"

import { type ModelChoice, ModelPicker, PICKER_ENGINES } from "@/features/model-picker"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { canUseCloudCli } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { Switch } from "@/shared/ui/switch"

import { FallbackPicker, fallbackRows } from "./fallback-picker"

/** The "Runs on" value for the cloud sandbox (runner ids are random base64url, never this). */
const SANDBOX = "sandbox"

/** The save button's words: saving, just saved, or what pressing it does. */
function saveLabel(saving: boolean, saved: boolean): string {
  if (saving) return "Saving…"

  return saved ? "Saved" : "Save engine"
}

/** Engine and model for one bot. Models come live from the provider (or the CLI) via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { user } = useRouteContext({ from: "/_authed" })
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
  const [runsOnly, setRunsOnly] = useState(bot.runsOnly)
  const [backgroundModel, setBackgroundModel] = useState(bot.backgroundModel)
  const [fallbacks, setFallbacks] = useState(() => fallbackRows(bot.fallbacks))

  const saved = save.isSuccess
  const onRunner = RunnerEngine.safeParse(engineId).success
  const cloud = canUseCloudCli(user)
  const runnerMissing = onRunner && !cloud && !runners.some((runner) => runner.id === runnerId)
  const runnerValue = runnerMissing ? null : runnerId

  const dirty =
    engineId !== bot.engineId ||
    model !== bot.model ||
    backgroundModel !== bot.backgroundModel ||
    !sameChoices(
      fallbacks.map((row) => row.choice),
      bot.fallbacks,
    ) ||
    (onRunner ? runnerId : null) !== bot.runnerId ||
    (onRunner && runsOnly !== bot.runsOnly)

  const runnerItems = runners.map((runner) => ({ value: runner.id, label: runnerLabel(runner) }))

  if (cloud) runnerItems.unshift({ value: SANDBOX, label: "Vex cloud computer" })

  const sameEngine = PICKER_ENGINES.filter((engine) => engine.id === engineId)

  function onPick(choice: ModelChoice) {
    // A background model belongs to its engine; switching engine drops it.
    if (choice.engineId !== engineId) setBackgroundModel(null)

    setEngineId(choice.engineId)
    setModel(choice.model)
  }

  function onSave() {
    if (runnerMissing) return

    save.mutate({
      botId: bot.id,
      engineId,
      model,
      runnerId: onRunner ? runnerId : null,
      runsOnly: onRunner ? runsOnly : bot.runsOnly,
      backgroundModel,
      fallbacks: fallbacks.map((row) => row.choice),
    })
  }

  return (
    <div className="grid gap-6">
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
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="engine-background-model">Background model</Label>
          {backgroundModel === null ? null : (
            <Button variant="ghost" size="xs" onClick={() => setBackgroundModel(null)}>
              Use main model
            </Button>
          )}
        </div>
        <ModelPicker
          id="engine-background-model"
          engines={sameEngine}
          engineId={engineId}
          model={backgroundModel ?? model}
          onChange={(choice) => setBackgroundModel(choice.model === model ? null : choice.model)}
        />
        <p id="engine-background-model-hint" className="text-xs text-pretty text-muted-foreground">
          {backgroundModel === null
            ? "Same as the main model. Pick a cheaper one for routines, check-ins, webhooks and commitment checks."
            : "Routines, check-ins, webhooks and commitment checks run on this; chats keep the main model."}
        </p>
      </div>

      <FallbackPicker main={{ engineId, model }} rows={fallbacks} onChange={setFallbacks} />

      {onRunner ? (
        <div className="grid gap-2">
          <Label htmlFor="runs-on">Runs on</Label>
          <Select
            value={runnerValue ?? (cloud ? SANDBOX : null)}
            items={runnerItems}
            onValueChange={(next) => setRunnerId(next === SANDBOX ? null : next)}
          >
            <SelectTrigger
              id="runs-on"
              aria-describedby="runs-on-hint"
              className="w-full"
              disabled={runnerItems.length === 0}
            >
              <SelectValue placeholder="Select a computer" />
            </SelectTrigger>
            <SelectContent>
              {cloud ? <SelectItem value={SANDBOX}>Vex cloud computer</SelectItem> : null}
              {runners.map((runner) => (
                <SelectItem key={runner.id} value={runner.id}>
                  {runnerLabel(runner)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id="runs-on-hint" className="text-xs text-pretty text-muted-foreground">
            {runnerMissing
              ? "Select a computer for this engine. "
              : "New chats start here. Your own computer runs it with your login and files. "}
            <Link to="/settings/runners" className={QUIET_LINK}>
              Manage computers
            </Link>
          </p>
          <div className="mt-2 flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="runs-only">Only run here</Label>
              <p id="runs-only-hint" className="text-xs text-pretty text-muted-foreground">
                Chats can&apos;t move elsewhere and it can&apos;t join projects on other computers.
              </p>
            </div>
            <Switch
              id="runs-only"
              aria-describedby="runs-only-hint"
              checked={runsOnly}
              onCheckedChange={setRunsOnly}
            />
          </div>
        </div>
      ) : null}

      <Button
        size="lg"
        className="w-full"
        disabled={!model || !dirty || runnerMissing || save.isPending}
        onClick={() => onSave()}
      >
        {saveLabel(save.isPending, saved && !dirty)}
      </Button>
    </div>
  )
}

/** Whether two fallback lists name the same engines and models in the same order. */
function sameChoices(a: readonly EngineChoice[], b: readonly EngineChoice[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (choice, index) => choice.engineId === b[index]?.engineId && choice.model === b[index]?.model,
    )
  )
}

/** A runner's name, marked when it needs an update or is offline. */
function runnerLabel(runner: RunnerSummary) {
  if (runner.outdated) return `${runner.name} (update needed)`

  return runner.online ? runner.name : `${runner.name} (offline)`
}
