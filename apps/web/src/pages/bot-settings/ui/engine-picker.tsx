import { engineById, ENGINES } from "@kriyabot/engines/catalog"
import { groupModels, locateModel, modelIdFor } from "@kriyabot/engines/model-groups"
import type { Bot, ModelInfo } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine, type RunnerSummary } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

type ModelList =
  | { status: "loading" }
  | { status: "ready"; models: ModelInfo[] }
  | { status: "failed"; message: string }

/** Searchable model picker, one entry per model; reasoning levels get their own select. */
function ModelCombobox({
  list,
  value,
  onChange,
}: {
  list: ModelList
  value: string
  onChange: (model: string) => void
}) {
  const [open, setOpen] = useState(false)
  const groups = list.status === "ready" ? groupModels(list.models) : []
  const located = locateModel(groups, value)

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            aria-haspopup="listbox"
            aria-label="Model"
            aria-expanded={open}
            disabled={list.status === "loading"}
            className="min-w-0 flex-1 justify-between font-normal"
          >
            <span className="truncate">
              {list.status === "loading"
                ? "Loading models…"
                : (located?.group.label ?? (value || "Pick a model"))}
            </span>
            <ChevronsUpDownIcon className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search models…" />
            <CommandList>
              <CommandEmpty>No model matches.</CommandEmpty>
              <CommandGroup>
                {groups.map((group) => (
                  <CommandItem
                    key={group.id}
                    value={`${group.label} ${group.id}`}
                    onSelect={() => {
                      onChange(modelIdFor(group, located?.level ?? null))
                      setOpen(false)
                    }}
                  >
                    <CheckIcon className={cn(group.id !== located?.group.id && "opacity-0")} />
                    <span className="truncate">{group.label}</span>
                    {group.toolCalling ? (
                      <span className="ml-auto text-xs text-muted-foreground">tools</span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {located && located.group.levels.length > 0 ? (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger aria-label="Reasoning" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {located.group.levels.map((entry) => (
              <SelectItem key={entry.modelId} value={entry.modelId}>
                {entry.level}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </>
  )
}

/** The "Runs on" value for the cloud sandbox (runner ids are random base64url, never this). */
const SANDBOX = "sandbox"

/** Engine and model for one bot. Models come live from the provider (or the CLI) via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [engineId, setEngineId] = useState(bot.engineId)
  const [model, setModel] = useState(bot.model)
  const [list, setList] = useState<ModelList>({ status: "loading" })
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [runnerId, setRunnerId] = useState(bot.runnerId)
  const [runners, setRunners] = useState<RunnerSummary[]>([])
  const onRunner = RunnerEngine.safeParse(engineId).success

  useEffect(() => {
    void actions.listRunners().then(setRunners)
  }, [actions])

  useEffect(() => {
    let current = true

    void (async () => {
      try {
        const models = await actions.listModels(engineId)

        if (current) setList({ status: "ready", models })
      } catch (cause) {
        if (current) {
          setList({
            status: "failed",
            message: errorMessage(cause, "Could not load models"),
          })
        }
      }
    })()

    return () => {
      current = false
    }
  }, [actions, engineId])

  function onEngine(next: string) {
    setEngineId(next)
    setList({ status: "loading" })
    setModel(next === bot.engineId ? bot.model : (engineById(next)?.defaultModel ?? ""))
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

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor="engine">Engine</Label>
        <Select value={engineId} onValueChange={onEngine}>
          <SelectTrigger id="engine" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ENGINES.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {onRunner ? (
        <div className="grid gap-2">
          <Label htmlFor="runs-on">Runs on</Label>
          <Select
            value={runnerId ?? SANDBOX}
            onValueChange={(next) => setRunnerId(next === SANDBOX ? null : next)}
          >
            <SelectTrigger id="runs-on" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SANDBOX}>Cloud sandbox</SelectItem>
              {runners.map((runner) => (
                <SelectItem key={runner.id} value={runner.id}>
                  {runner.name} {runner.online ? "" : "(offline)"}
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

      <div className="grid gap-2">
        <Label>Model</Label>
        <div className="flex gap-2">
          {list.status === "failed" ? (
            <Input
              aria-label="Model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
            />
          ) : (
            <ModelCombobox list={list} value={model} onChange={setModel} />
          )}
        </div>
        {list.status === "failed" ? (
          <p className="text-xs text-destructive">{list.message} Type a model id instead.</p>
        ) : null}
      </div>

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
