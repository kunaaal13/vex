import { cn } from "cn"
import { type PointerEvent, useState } from "react"

import { useOnChange } from "@/shared/hooks/use-on-change"
import { clamp, hexToHsv, type Hsv, hsvToHex } from "@/shared/lib/color"

import { Popover, PopoverContent, PopoverTrigger } from "./popover"

/** The hue strip's rainbow, red to red. */
const HUE_GRADIENT =
  "linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)"

/** The pointer's position inside an element, as fractions 0–1 from its left and top. */
function pointerFraction(event: PointerEvent<HTMLElement>): { x: number; y: number } {
  const rect = event.currentTarget.getBoundingClientRect()

  return {
    x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
  }
}

/** Pointer handlers that report every position while the pointer is down on an element. */
function dragHandlers(onMove: (fraction: { x: number; y: number }) => void) {
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId)
      onMove(pointerFraction(event))
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) onMove(pointerFraction(event))
    },
  }
}

/** A visually hidden range input: keyboard and screen-reader access for a drawn control. */
function HiddenRange({
  label,
  value,
  max,
  step,
  valueText,
  onChange,
}: {
  label: string
  value: number
  max: number
  step: number
  valueText: string
  onChange: (value: number) => void
}) {
  return (
    <input
      type="range"
      aria-label={label}
      aria-valuetext={valueText}
      min={0}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="peer sr-only"
    />
  )
}

/** The thumb's look: a white ring filled with the colour under it. */
const THUMB =
  "pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgb(0_0_0/0.25),0_1px_4px_rgb(0_0_0/0.35)]"

/** The square: saturation left to right, brightness bottom to top, for the current hue. */
function SaturationArea({ hsv, onChange }: { hsv: Hsv; onChange: (next: Hsv) => void }) {
  const saturation = Math.round(hsv.s * 100)
  const brightness = Math.round(hsv.v * 100)

  return (
    <div className="relative rounded-xl has-focus-visible:ring-2 has-focus-visible:ring-ring">
      <HiddenRange
        label="Saturation"
        value={saturation}
        max={100}
        step={1}
        valueText={`${saturation}%`}
        onChange={(next) => onChange({ ...hsv, s: next / 100 })}
      />
      <HiddenRange
        label="Brightness"
        value={brightness}
        max={100}
        step={1}
        valueText={`${brightness}%`}
        onChange={(next) => onChange({ ...hsv, v: next / 100 })}
      />
      <div
        aria-hidden="true"
        className="relative aspect-square w-full cursor-crosshair touch-none rounded-xl"
        style={{
          backgroundColor: `hsl(${hsv.h} 100% 50%)`,
          backgroundImage:
            "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
        }}
        {...dragHandlers(({ x, y }) => onChange({ ...hsv, s: x, v: 1 - y }))}
      >
        <span
          className={cn(THUMB, "size-5")}
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: hsvToHex(hsv),
          }}
        />
      </div>
    </div>
  )
}

/** The hue strip under the square, with the angle beside its label. */
function HueSlider({ hsv, onChange }: { hsv: Hsv; onChange: (next: Hsv) => void }) {
  const degrees = Math.round(hsv.h)

  return (
    <div className="grid gap-1.5 px-1">
      <div className="flex items-center justify-between text-md">
        <span className="font-medium text-foreground">Hue</span>
        <span className="text-muted-foreground tabular-nums">{degrees}°</span>
      </div>
      <div className="relative rounded-full has-focus-visible:ring-2 has-focus-visible:ring-ring">
        <HiddenRange
          label="Hue"
          value={degrees}
          max={360}
          step={1}
          valueText={`${degrees} degrees`}
          onChange={(next) => onChange({ ...hsv, h: next })}
        />
        <div
          aria-hidden="true"
          className="relative h-7 cursor-pointer touch-none rounded-full"
          style={{ backgroundImage: HUE_GRADIENT }}
          {...dragHandlers(({ x }) => onChange({ ...hsv, h: x * 360 }))}
        >
          {/* The thumb stays inside the rounded ends: its centre runs from one radius to the other. */}
          <span
            className={cn(THUMB, "top-1/2 size-6")}
            style={{
              left: `calc(0.875rem + (100% - 1.75rem) * ${hsv.h / 360})`,
              backgroundColor: `hsl(${hsv.h} 100% 50%)`,
            }}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * A round swatch of `value` that opens a picker: saturation and brightness in a square, hue on a
 * strip. Reports each change as `#rrggbb` while dragging. Its own hue is kept, so dragging into
 * grey and back does not lose it.
 */
export function ColorPicker({
  value,
  onChange,
  label,
  className,
}: {
  value: string
  onChange: (hex: string) => void
  label: string
  className?: string
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(value))

  // A value set from outside (a typed hex, a preset) moves the picker; its own changes do not.
  useOnChange(value, (next) => {
    if (next.toLowerCase() !== hsvToHex(hsv)) setHsv(hexToHsv(next))
  })

  function change(next: Hsv) {
    setHsv(next)
    onChange(hsvToHex(next))
  }

  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${label}: ${value}`}
        className={cn(
          "size-7 shrink-0 cursor-pointer rounded-full border border-border shadow-xs/5 outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        style={{ backgroundColor: value }}
      />
      <PopoverContent align="end" className="w-64 gap-3 p-2 pb-3">
        <SaturationArea hsv={hsv} onChange={change} />
        <HueSlider hsv={hsv} onChange={change} />
      </PopoverContent>
    </Popover>
  )
}
