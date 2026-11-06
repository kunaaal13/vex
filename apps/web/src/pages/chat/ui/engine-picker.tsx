import { engineById, ENGINES } from "@kriyabot/engines/catalog"
import { groupModels, locateModel, modelIdFor } from "@kriyabot/engines/model-groups"
import type { Bot, ModelInfo } from "@kriyabot/protocol/hub-socket"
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
            size="sm"
            aria-haspopup="listbox"
            aria-label="Model"
            aria-expanded={open}
            disabled={list.status === "loading"}
            className="w-48 justify-between font-normal"
          >
            <span className="truncate">
              {list.status === "loading"
                ? "Loading models…"
                : (located?.group.label ?? (value || "Pick a model"))}
            </span>
            <ChevronsUpDownIcon className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="end">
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
                    <CheckIcon
                      className={group.id === located?.group.id ? "opacity-100" : "opacity-0"}
                    />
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
          <SelectTrigger size="sm" aria-label="Reasoning" className="w-28">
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

/** Engine + model switcher for one bot. Models come live from the provider (or the CLI) via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [engineId, setEngineId] = useState(bot.engineId)
  const [model, setModel] = useState(bot.model)
  const [list, setList] = useState<ModelList>({ status: "loading" })
  const [error, setError] = useState<string | null>(null)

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
            message: cause instanceof Error ? cause.message : "Could not load models",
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
      await actions.updateBot({ botId: bot.id, engineId, model })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save")
    }
  }

  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <Select value={engineId} onValueChange={onEngine}>
        <SelectTrigger size="sm" aria-label="Engine" className="w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {ENGINES.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {list.status === "failed" ? (
        <Input
          aria-label="Model"
          value={model}
          onChange={(event) => setModel(event.target.value)}
          className="h-8 w-56 text-xs"
        />
      ) : (
        <ModelCombobox list={list} value={model} onChange={setModel} />
      )}

      <Button size="sm" variant="outline" disabled={!model} onClick={() => void onSave()}>
        Save
      </Button>
      {list.status === "failed" ? (
        <span className="text-xs text-destructive">{list.message}</span>
      ) : null}
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </div>
  )
}
