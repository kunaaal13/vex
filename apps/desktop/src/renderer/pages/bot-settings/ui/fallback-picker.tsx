import { ENGINES } from "@kriyabot/engines/catalog"
import { type EngineChoice, MAX_FALLBACKS } from "@kriyabot/protocol/engine-status"

import { ModelPicker, PICKER_ENGINES } from "@/features/model-picker"
import { Button } from "@/shared/ui/button"
import { Plus, X } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { IconTooltip } from "@/shared/ui/tooltip"

/** One fallback row: its choice, and a key that stays while the choice changes. */
export interface FallbackRow {
  key: string
  choice: EngineChoice
}

/** Rows for a bot's saved fallbacks. */
export function fallbackRows(fallbacks: readonly EngineChoice[]): FallbackRow[] {
  return fallbacks.map((choice) => ({ key: crypto.randomUUID(), choice }))
}

const sameChoice = (a: EngineChoice, b: EngineChoice) =>
  a.engineId === b.engineId && a.model === b.model

/** A new fallback: the first engine neither the main choice nor a fallback uses, on its default model. */
function nextFallback(main: EngineChoice, rows: readonly FallbackRow[]): EngineChoice {
  const used = new Set([main.engineId, ...rows.map((row) => row.choice.engineId)])
  const engine = ENGINES.find((candidate) => !used.has(candidate.id)) ?? ENGINES[0]

  return { engineId: engine?.id ?? main.engineId, model: engine?.defaultModel ?? main.model }
}

/**
 * The bot's fallbacks under its main model: an ordered list of engine and model pickers, each
 * removable, tried in turn when the main engine hits a limit or fails.
 */
export function FallbackPicker({
  main,
  rows,
  onChange,
}: {
  main: EngineChoice
  rows: readonly FallbackRow[]
  onChange: (rows: FallbackRow[]) => void
}) {
  const full = rows.length >= MAX_FALLBACKS

  // Each engine and model once, never the main one: it is always tried first.
  function change(next: readonly FallbackRow[]) {
    onChange(
      next.filter(
        (row, index) =>
          !sameChoice(row.choice, main) &&
          !next.slice(0, index).some((earlier) => sameChoice(earlier.choice, row.choice)),
      ),
    )
  }

  function add() {
    change([...rows, { key: crypto.randomUUID(), choice: nextFallback(main, rows) }])
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label id="engine-fallbacks">Fallbacks</Label>
        {full ? null : (
          <Button variant="ghost" size="xs" onClick={add}>
            <Plus aria-hidden="true" />
            Add fallback
          </Button>
        )}
      </div>
      {rows.length > 0 ? (
        <ol aria-labelledby="engine-fallbacks" className="grid gap-2">
          {rows.map((row, index) => (
            <li key={row.key} className="flex items-center gap-2">
              <ModelPicker
                id={`engine-fallback-${row.key}`}
                engines={PICKER_ENGINES}
                engineId={row.choice.engineId}
                model={row.choice.model}
                onChange={(choice) => change(rows.with(index, { key: row.key, choice }))}
                className="min-w-0 flex-1"
              />
              <IconTooltip label="Remove fallback">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove fallback ${index + 1}`}
                  onClick={() => change(rows.filter((other) => other.key !== row.key))}
                >
                  <X aria-hidden="true" />
                </Button>
              </IconTooltip>
            </li>
          ))}
        </ol>
      ) : null}
      <p className="text-xs text-pretty text-muted-foreground">
        {rows.length === 0
          ? "None. Add an engine to take over when the main one hits a limit, runs out of credits or needs a new sign-in."
          : "Tried in order when the main engine hits a limit, runs out of credits, needs a new sign-in or fails. Each new message starts on the main engine again."}
      </p>
    </div>
  )
}
