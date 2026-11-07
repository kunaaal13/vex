// Engine and model picker in the style of Synara's composer model picker (synara apps/web/src/
// components/chat/ComposerModelPicker.tsx, ComposerModelPickerTabs.tsx, ComposerModelPickerRow.tsx,
// ComposerModelPickerTraitRows.tsx, ComposerModelMenuTrigger.tsx): a trigger with the engine mark
// and model name, engines listed down the left, a searchable model list on the right with a check
// on the one in use, and an effort row for models that list reasoning levels.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import {
  groupModels,
  locateModel,
  modelIdFor,
  type ModelGroup,
} from "@kriyabot/engines/model-groups"
import type { ModelFacts, ModelInfo, ModelPrice } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { isUndefined } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { BrainIcon, ChevronDownIcon, ImageIcon, WrenchIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { EffortSlider } from "@/shared/ui/effort-slider"
import { Input } from "@/shared/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

/** One engine tab: its id (also the logo key), a short name and a one-line hint on billing. */
export interface ModelPickerEngine {
  id: string
  name: string
  hint: string
}

/** The engine and model a pick stores. */
export interface ModelChoice {
  engineId: string
  model: string
}

type ModelList =
  | { status: "loading" }
  | { status: "ready"; groups: ModelGroup[] }
  | { status: "failed"; message: string }

const LOADING: ModelList = { status: "loading" }

/** Subscription CLIs run on the user's own plan; the rest bill an API key (or Cloudflare). */
const PLAN_ENGINES = new Set(["codex", "claude-code"])

const ENGINE_GROUPS = [
  { label: "Your plans", match: (id: string) => PLAN_ENGINES.has(id) },
  { label: "API", match: (id: string) => !PLAN_ENGINES.has(id) },
] as const

/**
 * The mark for a model row. Gateways (Workers AI, OpenRouter) name the maker in the id
 * (`@cf/openai/gpt-oss-120b`, `anthropic/claude-…`); everything else shows its engine.
 */
function modelLogoKey(engineId: string, modelId: string): string {
  if (engineId !== "workers-ai" && engineId !== "openrouter") return engineId

  const maker = modelId.replace(/^@cf\//, "").split("/")[0]

  return maker && maker !== modelId ? maker : engineId
}

/** 200000 → "200k", 1048576 → "1M": a context window at a glance. */
function contextLabel(tokens: number): string {
  // Floor, so 1,048,576 and 1,050,000 both read "1M" rather than "1.1M".
  if (tokens >= 1_000_000) return `${Math.floor(tokens / 100_000) / 10}M`

  return `${Math.round(tokens / 1000)}k`
}

/** USD per million tokens, short: 15 → "$15", 0.35 → "$0.35", 0.016 → "$0.016". */
function dollars(perM: number): string {
  return `$${Number(perM.toPrecision(perM >= 1 ? 3 : 2))}`
}

/** The row's price: input and output per million, "In plan" on a subscription, or nothing. */
function priceLabel(price: ModelPrice): { short: string; long: string } | null {
  if (price.kind === "unknown") return null

  if (price.kind === "plan") {
    return { short: "In plan", long: `In your ${price.plan} plan: no per-token cost` }
  }

  if (price.inputPerM === 0 && price.outputPerM === 0) {
    return { short: "Free", long: "Free on this engine" }
  }

  const cached = isUndefined(price.cacheReadPerM)
    ? ""
    : `, cached input ${dollars(price.cacheReadPerM)}`

  return {
    short: `${dollars(price.inputPerM)} · ${dollars(price.outputPerM)} /M`,
    long: `${dollars(price.inputPerM)} input, ${dollars(price.outputPerM)} output per million tokens${cached}`,
  }
}

/** What the model does beyond text, for the row's glyphs and screen readers. */
function capabilities(facts: ModelFacts): { key: string; label: string; Icon: typeof ImageIcon }[] {
  return [
    { key: "image", label: "Sees images", Icon: ImageIcon, on: facts.input.image },
    { key: "tools", label: "Calls tools", Icon: WrenchIcon, on: facts.toolCall },
    { key: "reasoning", label: "Reasons", Icon: BrainIcon, on: facts.reasoning },
  ].filter((capability) => capability.on)
}

/** A model row's muted right-hand line: capability glyphs, context window and price. */
function ModelMeta({ facts }: { facts: ModelFacts }) {
  const price = priceLabel(facts.price)
  const caps = capabilities(facts)
  const context = facts.context > 0 ? contextLabel(facts.context) : null
  const summary = [
    ...caps.map((capability) => capability.label),
    context ? `${context} context` : null,
    price?.long,
  ]
    .filter(Boolean)
    .join(", ")

  return (
    <span
      title={summary}
      className="ms-auto flex shrink-0 items-center gap-2 ps-2 text-2xs text-muted-foreground tabular-nums"
    >
      <span className="sr-only">{summary}</span>
      {caps.length > 0 ? (
        <span aria-hidden="true" className="flex items-center gap-1">
          {caps.map(({ key, Icon }) => (
            <Icon key={key} className="size-3 opacity-60" />
          ))}
        </span>
      ) : null}
      {context ? <span aria-hidden="true">{context}</span> : null}
      {price ? <span aria-hidden="true">{price.short}</span> : null}
    </span>
  )
}

/** Fetches each engine's models once per mount, so flipping tabs back and forth is instant. */
function useModelLists(
  engineIds: readonly string[],
  loadModels: (engineId: string) => Promise<ModelInfo[]>,
) {
  const [lists, setLists] = useState<Record<string, ModelList>>({})
  // Ids already asked for; a ref, so the effect re-running (or Strict Mode) never asks twice.
  const requested = useRef(new Set<string>())
  const key = engineIds.join(" ")

  useEffect(() => {
    for (const id of key.split(" ")) {
      if (requested.current.has(id)) continue

      requested.current.add(id)

      void (async () => {
        let next: ModelList

        try {
          const models = await loadModels(id)

          next = { status: "ready", groups: groupModels(models) }
        } catch (cause) {
          next = { status: "failed", message: errorMessage(cause, "Could not load models.") }
        }

        setLists((previous) => ({ ...previous, [id]: next }))
      })()
    }
  }, [key, loadModels])

  return (engineId: string): ModelList => lists[engineId] ?? LOADING
}

/** The trigger's text: engine name, model name and, when it has one, the reasoning level. */
function TriggerLabel({
  engine,
  list,
  model,
}: {
  engine: ModelPickerEngine | undefined
  list: ModelList
  model: string
}) {
  const located = list.status === "ready" ? locateModel(list.groups, model) : null
  const loading = list.status === "loading" && !model
  const modelName = located?.group.label ?? (model || "Pick a model")

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {engine ? <span className="shrink-0 text-text-secondary">{engine.name}</span> : null}
      <span className="min-w-0 truncate text-foreground">
        {loading ? "Loading models…" : modelName}
      </span>
      {located?.level ? (
        <span className="shrink-0 text-text-tertiary">· {located.level}</span>
      ) : null}
    </span>
  )
}

/** Fallback when the engine cannot list its models: say why, then take a typed model id. */
function ManualModel({ message, onUse }: { message: string; onUse: (model: string) => void }) {
  const [draft, setDraft] = useState("")
  const id = draft.trim()

  return (
    <div className="grid gap-2 p-2">
      <p className="text-xs text-destructive">{message}</p>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()

          if (id) onUse(id)
        }}
      >
        <Input
          aria-label="Model id"
          placeholder="Type a model id"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!id}>
          Use
        </Button>
      </form>
    </div>
  )
}

/**
 * Engine and model picker: a trigger showing the engine's mark and the model, opening a panel with
 * engine tabs, a searchable model list and an effort row. Models load per engine on demand.
 */
export function ModelPicker({
  engines,
  engineId,
  model,
  onChange,
  loadModels,
  id,
  compact = false,
  className,
}: {
  engines: readonly ModelPickerEngine[]
  /** The engine in use. */
  engineId: string
  /** The model id in use, with its `[level]` suffix when it has one. */
  model: string
  onChange: (choice: ModelChoice) => void
  loadModels: (engineId: string) => Promise<ModelInfo[]>
  id?: string
  /** A small pill (in the composer) instead of a full-width field. */
  compact?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [browsing, setBrowsing] = useState(engineId)
  const listFor = useModelLists([engineId, browsing], loadModels)
  const engine = engines.find((option) => option.id === engineId)
  const browsed = engines.find((option) => option.id === browsing)
  const list = listFor(browsing)
  const current = listFor(engineId)
  const onCurrent = browsing === engineId
  const located = current.status === "ready" ? locateModel(current.groups, model) : null
  const groups = list.status === "ready" ? list.groups : []
  const levels = onCurrent ? (located?.group.levels ?? []) : []

  function onOpenChange(next: boolean) {
    // Each opening starts on the engine in use, not on a tab left open last time.
    if (next) setBrowsing(engineId)

    setOpen(next)
  }

  // Picking keeps the panel open (to set effort or compare); a click outside or Escape closes it.
  function pick(next: string) {
    onChange({ engineId: browsing, model: next })
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            variant={compact ? "ghost" : "outline"}
            size={compact ? "sm" : "default"}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={compact ? "Engine and model" : undefined}
            className={cn(
              "min-w-0 gap-2 font-normal",
              compact
                ? "h-8 max-w-64 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                : "w-full justify-between",
              className,
            )}
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          <EngineLogo engine={modelLogoKey(engineId, model)} className="size-3.5" />
          <TriggerLabel engine={compact ? undefined : engine} list={current} model={model} />
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side={compact ? "top" : "bottom"}
        className="w-[min(40rem,calc(100vw-2rem))] overflow-hidden p-0"
        aria-label="Engine and model"
      >
        <div className="grid h-[min(26rem,calc(100svh-8rem))] grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[12rem_minmax(0,1fr)] sm:grid-rows-1">
          <nav
            aria-label="Engine"
            className="flex gap-0.5 overflow-x-auto border-b border-border-light p-1.5 sm:flex-col sm:overflow-x-hidden sm:overflow-y-auto sm:border-r sm:border-b-0"
          >
            {ENGINE_GROUPS.map((group) => ({
              ...group,
              engines: engines.filter((option) => group.match(option.id)),
            }))
              .filter((group) => group.engines.length > 0)
              .map((group) => (
                <div key={group.label} className="flex shrink-0 gap-0.5 sm:flex-col">
                  <p className="hidden px-2 pt-1.5 pb-0.5 text-2xs text-muted-foreground sm:block">
                    {group.label}
                  </p>
                  {group.engines.map((option) => {
                    const active = option.id === browsing

                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBrowsing(option.id)}
                        className={cn(
                          "flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-md whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "bg-secondary font-medium text-foreground"
                            : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                        )}
                      >
                        <EngineLogo engine={option.id} className="size-4" />
                        <span className="min-w-0 flex-1 truncate">{option.name}</span>
                        {option.id === engineId ? (
                          <span
                            aria-label="In use"
                            className="size-1.5 shrink-0 rounded-full bg-success"
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ))}
          </nav>

          <div className="flex min-h-0 min-w-0 flex-col">
            <Command className="min-h-0 flex-1 rounded-none p-0">
              <CommandInput placeholder={`Search ${browsed?.name ?? ""} models…`} />
              {browsed ? (
                <p className="truncate border-b border-border-light px-3 py-1.5 text-2xs text-muted-foreground">
                  {browsed.hint}
                </p>
              ) : null}

              {list.status === "failed" ? (
                <ManualModel key={browsing} message={list.message} onUse={pick} />
              ) : (
                <CommandList className="max-h-none min-h-0 flex-1 overflow-y-auto">
                  {list.status === "loading" ? (
                    <p className="py-6 text-center text-md text-muted-foreground">
                      Loading models…
                    </p>
                  ) : (
                    <CommandEmpty>No model matches.</CommandEmpty>
                  )}
                  <CommandGroup>
                    {groups.map((group) => {
                      const selected = onCurrent && group.id === located?.group.id
                      const maker = modelLogoKey(browsing, group.modelId)

                      return (
                        <CommandItem
                          key={group.id}
                          value={`${group.label} ${group.id}`}
                          data-checked={selected}
                          aria-current={selected ? "true" : undefined}
                          onSelect={() => pick(modelIdFor(group, located?.level ?? null))}
                          className="h-9"
                        >
                          {maker === browsing ? null : (
                            <EngineLogo engine={maker} className="size-3.5" />
                          )}
                          <span className={cn("truncate", selected && "font-medium")}>
                            {group.label}
                          </span>
                          {group.facts ? <ModelMeta facts={group.facts} /> : null}
                          {!group.facts && group.toolCalling ? (
                            <span className="shrink-0 rounded-full bg-secondary px-1.5 text-3xs text-muted-foreground">
                              tools
                            </span>
                          ) : null}
                        </CommandItem>
                      )
                    })}
                  </CommandGroup>
                </CommandList>
              )}
            </Command>

            {levels.length > 0 ? (
              <div className="mt-auto border-t border-border-light px-3 pt-2 pb-2.5">
                <EffortSlider
                  levels={levels.map((entry) => ({ value: entry.modelId, label: entry.level }))}
                  value={model}
                  defaultValue={levels.find((entry) => entry.level === "medium")?.modelId}
                  onChange={(next) => onChange({ engineId, model: next })}
                />
              </div>
            ) : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
