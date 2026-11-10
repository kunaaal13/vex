// Reasoning effort as a stepped slider, after synara components/chat/ComposerEffortSliderCard.tsx:
// the level's name centred above, a reset to the default on the right, a stop per level.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import { RotateCcw } from "lucide-react"

import { Slider } from "./slider"

/** One stop on the slider: the value it stores and the word it shows. */
export interface EffortLevel {
  value: string
  label: string
}

/** Reasoning effort, from fastest to most thorough, as a slider with a stop per level. */
export function EffortSlider({
  levels,
  value,
  defaultValue,
  onChange,
  className,
}: {
  levels: readonly EffortLevel[]
  value: string
  /** Where reset goes; reset is off while the slider is already there. */
  defaultValue?: string | undefined
  onChange: (value: string) => void
  className?: string
}) {
  const found = levels.findIndex((level) => level.value === value)

  const index = Math.max(found, 0)

  const last = Math.max(levels.length - 1, 1)

  const canReset = defaultValue !== undefined && defaultValue !== value

  return (
    <div className={cn("px-1 pt-0.5 pb-1", className)}>
      <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_1.5rem] items-center gap-1">
        <span aria-hidden="true" className="size-6" />
        <span className="truncate text-center text-md font-medium text-brand capitalize">
          {levels[index]?.label ?? "Effort"}
        </span>
        <button
          type="button"
          aria-label="Reset effort to default"
          title="Reset to default"
          disabled={!canReset}
          onClick={() => defaultValue && onChange(defaultValue)}
          className="grid size-6 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-1 px-0.5">
        <Slider
          value={index}
          min={0}
          max={last}
          step={1}
          size="large"
          showStepMarks
          magnetic
          aria-label="Reasoning effort"
          valueText={levels[index]?.label}
          onValueChange={(next) => {
            const level = levels[next]

            if (level && level.value !== value) onChange(level.value)
          }}
        />
      </div>
    </div>
  )
}
