// A single-value slider on the brand accent, after synara components/ui/slider.tsx, on Base UI
// Slider. The thumb is edge-aligned (`thumbAlignment="edge"`) so it never overhangs the track;
// step marks sit in a rail inset by half a thumb so each dot lands under the thumb's centre.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Slider as SliderPrimitive } from "@base-ui/react/slider"
import { isNumber } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { useEffect, useState } from "react"

/**
 * Snap motion: quick, with a touch of overshoot so the thumb visibly lands on a stop. Base UI
 * places the thumb with `inset-inline-start` and sizes the fill with `width`.
 */
const MAGNETIC =
  "transition-[inset-inline-start,width] duration-180 ease-[cubic-bezier(0.22,1.1,0.36,1)] motion-reduce:transition-none"

function stepMarks(min: number, max: number, step: number): number[] {
  if (max <= min || step <= 0) return []

  const count = Math.round((max - min) / step)

  return Array.from({ length: count + 1 }, (_, index) => ((index * step) / (max - min)) * 100)
}

/** While dragging, the closed hand shows wherever the pointer goes. */
function useGrabbingCursor(active: boolean) {
  useEffect(() => {
    if (!active) return undefined

    const root = document.documentElement
    const previous = root.style.cursor

    root.style.cursor = "grabbing"

    return () => {
      root.style.cursor = previous
    }
  }, [active])
}

/**
 * A slider with one thumb. `large` is the tall, iOS-like control the effort card uses;
 * `showStepMarks` draws a dot per step; `magnetic` animates the thumb between stops.
 */
export function Slider({
  value,
  min,
  max,
  step = 1,
  disabled = false,
  size = "default",
  showStepMarks = false,
  magnetic = false,
  className,
  "aria-label": ariaLabel,
  valueText,
  onValueChange,
}: {
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  size?: "default" | "large"
  showStepMarks?: boolean
  magnetic?: boolean
  className?: string
  "aria-label": string
  /** Spoken value for assistive tech. */
  valueText?: string | undefined
  onValueChange: (value: number) => void
}) {
  const [pressed, setPressed] = useState(false)
  const marks = showStepMarks ? stepMarks(min, max, step) : []
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0

  useGrabbingCursor(pressed)

  useEffect(() => {
    if (!pressed) return undefined

    const release = () => setPressed(false)

    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)

    return () => {
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
    }
  }, [pressed])

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      value={value}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      thumbAlignment="edge"
      onValueChange={(next) => {
        if (isNumber(next)) onValueChange(next)
      }}
      data-pressed={pressed || undefined}
      className={cn(
        "group/slider relative flex w-full touch-none items-center select-none data-disabled:cursor-not-allowed data-disabled:opacity-64",
        size === "large"
          ? "[--slider-mark:--spacing(1)] [--slider-thumb:--spacing(7)] [--slider-track:--spacing(6)]"
          : "[--slider-mark:--spacing(1)] [--slider-thumb:--spacing(5)] [--slider-track:--spacing(3)]",
        className,
      )}
    >
      <SliderPrimitive.Control
        className="flex w-full cursor-grab items-center py-0.5 group-data-pressed/slider:cursor-grabbing data-disabled:cursor-not-allowed"
        onPointerDown={(event) => {
          if (!disabled && event.button === 0) setPressed(true)
        }}
      >
        <SliderPrimitive.Track className="relative h-(--slider-track) w-full overflow-visible rounded-full bg-foreground/14">
          {/* At the minimum the fill hides under the thumb, but anti-aliasing leaves a sliver. */}
          <SliderPrimitive.Indicator
            className={cn(
              "rounded-full bg-brand",
              magnetic && MAGNETIC,
              magnetic && "transition-[inset-inline-start,width,opacity]",
              percent <= 0 && "opacity-0",
            )}
          />
          {marks.length > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-[calc(var(--slider-thumb)/2)] left-[calc(var(--slider-thumb)/2)]"
            >
              {marks.map((mark) => (
                <span
                  key={mark}
                  className={cn(
                    "absolute top-1/2 size-(--slider-mark) -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-180 motion-reduce:transition-none",
                    mark <= percent + Number.EPSILON ? "bg-white/55" : "bg-foreground/28",
                  )}
                  style={{ left: `${mark}%` }}
                />
              ))}
            </span>
          ) : null}
          <SliderPrimitive.Thumb
            aria-label={ariaLabel}
            aria-valuetext={valueText}
            className={cn(
              "size-(--slider-thumb) cursor-grab rounded-full outline-none group-data-pressed/slider:cursor-grabbing has-focus-visible:ring-2 has-focus-visible:ring-ring/40 has-focus-visible:ring-offset-1 has-focus-visible:ring-offset-background",
              magnetic && MAGNETIC,
            )}
          >
            {/* Press feedback scales this inner disc: Base UI measures the Thumb to place it. */}
            <span
              aria-hidden="true"
              className="block size-full rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.12),0_0_0_0.5px_rgba(0,0,0,0.05)] transition-[scale,box-shadow] duration-150 ease-out group-data-pressed/slider:scale-105 group-data-pressed/slider:shadow-[0_2px_5px_rgba(0,0,0,0.14),0_0_0_0.5px_rgba(0,0,0,0.05)] motion-reduce:transition-none"
            />
          </SliderPrimitive.Thumb>
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}
