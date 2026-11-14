import {
  BOT_AVATAR_KINDS,
  type BotHeadShape,
  BotHeadShape as HeadShapes,
  type BotLook,
  type ColorSwatch,
  lookOf,
  sameLook,
  SCREEN_COLORS,
  SHELL_COLORS,
  TRIM_COLORS,
} from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"

import { BotAvatar } from "./bot-avatar"
import { ColorPicker } from "./color-picker"
import { SegmentedControl, SegmentedControlItem } from "./segmented-control"

const SHAPE_NAMES = {
  rectangle: "Rectangle",
  square: "Square",
  circle: "Circle",
  hexagon: "Hexagon",
} satisfies Record<BotHeadShape, string>

/** One colour row in the card: the label with the picked colour's name under it, then the dots. */
function Row({
  label,
  value,
  children,
}: {
  label: string
  value: string
  children: React.ReactNode
}) {
  return (
    <fieldset className="flex items-center gap-4 px-4 py-3">
      <legend className="sr-only">{label}</legend>
      <div aria-hidden="true" className="grid w-20 shrink-0 gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        <span className="truncate text-xs text-muted-foreground">{value}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </fieldset>
  )
}

/** The name of `hex` among `swatches`, or "Custom". */
function swatchName(swatches: readonly ColorSwatch[], hex: string): string {
  return swatches.find((swatch) => swatch.hex.toLowerCase() === hex.toLowerCase())?.name ?? "Custom"
}

const DOT =
  "size-5 cursor-pointer rounded-full border border-foreground/10 ring-offset-[1.5px] ring-offset-background transition-shadow outline-none hover:ring-2 hover:ring-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"

/** Colour dots, then the app's colour picker for any other colour (a rainbow dot until used). */
function SwatchRow({
  label,
  swatches,
  value,
  onChange,
}: {
  label: string
  swatches: readonly ColorSwatch[]
  value: string
  onChange: (hex: string) => void
}) {
  const name = swatchName(swatches, value)
  const custom = name === "Custom"

  return (
    <Row label={label} value={name}>
      {swatches.map((swatch) => (
        <button
          key={swatch.hex}
          type="button"
          aria-label={`${label}: ${swatch.name}`}
          aria-pressed={swatch.name === name}
          onClick={() => onChange(swatch.hex)}
          className={cn(DOT, "aria-pressed:ring-2 aria-pressed:ring-foreground")}
          style={{ backgroundColor: swatch.hex }}
        />
      ))}
      <ColorPicker
        label={`${label}: custom colour`}
        value={value}
        onChange={onChange}
        className={cn(
          DOT,
          "shadow-none",
          custom
            ? "ring-2 ring-foreground"
            : "bg-[conic-gradient(#f87171,#facc15,#4ade80,#22d3ee,#818cf8,#e879f9,#f87171)]",
        )}
      />
    </Row>
  )
}

/**
 * Everything a bot's face can change. The preview stage holds the shape rail and the antenna
 * switch; under it, presets to start from and the shell, trim and LED colours.
 */
export function FaceEditor({
  value,
  onChange,
}: {
  value: BotLook
  onChange: (look: BotLook) => void
}) {
  return (
    <div className="grid gap-5">
      <div className="relative grid h-56 place-items-center overflow-hidden rounded-2xl bg-foreground/3">
        <fieldset className="absolute top-1/2 left-3 grid -translate-y-1/2 gap-1 rounded-xl border border-border bg-background/70 p-1">
          <legend className="sr-only">Shape</legend>
          {HeadShapes.options.map((shape) => (
            <button
              key={shape}
              type="button"
              aria-label={SHAPE_NAMES[shape]}
              aria-pressed={shape === value.shape}
              onClick={() => onChange({ ...value, shape })}
              className="grid size-10 cursor-pointer place-items-center rounded-lg transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary"
            >
              <BotAvatar avatar={{ ...value, shape, antenna: false }} size={26} />
            </button>
          ))}
        </fieldset>
        <BotAvatar avatar={value} size={128} />
        <div className="absolute top-3 right-3 flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Antenna</span>
          <SegmentedControl
            aria-label="Antenna"
            value={value.antenna ? "on" : "off"}
            onValueChange={(next) => onChange({ ...value, antenna: next === "on" })}
          >
            <SegmentedControlItem value="on">On</SegmentedControlItem>
            <SegmentedControlItem value="off">Off</SegmentedControlItem>
          </SegmentedControl>
        </div>
        <span className="absolute bottom-3 text-xs text-muted-foreground">
          {SHAPE_NAMES[value.shape]}
        </span>
      </div>
      <fieldset className="grid gap-2">
        <legend className="pb-2 text-sm text-muted-foreground">Start from a preset</legend>
        <div className="grid grid-cols-6 gap-1 sm:grid-cols-12">
          {BOT_AVATAR_KINDS.map((kind) => {
            const look = lookOf(kind)

            return (
              <button
                key={kind}
                type="button"
                aria-label={kind.replace("-", " ")}
                aria-pressed={sameLook(look, value)}
                onClick={() => onChange(look)}
                className="grid aspect-square cursor-pointer place-items-center rounded-lg transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary aria-pressed:ring-1 aria-pressed:ring-foreground/15"
              >
                <BotAvatar avatar={look} size={24} />
              </button>
            )
          })}
        </div>
      </fieldset>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-foreground/2">
        <SwatchRow
          label="Shell"
          swatches={SHELL_COLORS}
          value={value.color}
          onChange={(color) => onChange({ ...value, color })}
        />
        <SwatchRow
          label="Trim"
          swatches={TRIM_COLORS}
          value={value.trim}
          onChange={(trim) => onChange({ ...value, trim })}
        />
        <SwatchRow
          label="Screen"
          swatches={SCREEN_COLORS}
          value={value.screen}
          onChange={(screen) => onChange({ ...value, screen })}
        />
      </div>
    </div>
  )
}
