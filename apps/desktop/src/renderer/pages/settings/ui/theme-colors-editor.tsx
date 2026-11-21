import { useState } from "react"

import { useTheme } from "@/shared/hooks/use-theme"
import { useThemeColors } from "@/shared/hooks/use-theme-colors"
import { shownVariant } from "@/shared/lib/theme"
import {
  ALL_PRESETS,
  type ChromeTheme,
  hexContrast,
  isHexColor,
  parseThemeShareString,
  readableInk,
  themeShareString,
  type ThemeVariant,
  variantColors,
  type VariantTheme,
  withColors,
} from "@/shared/lib/theme-tokens"
import { Button } from "@/shared/ui/button"
import { ColorPicker } from "@/shared/ui/color-picker"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Copy, Download, MoreHorizontal, RotateCcw } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Slider } from "@/shared/ui/slider"
import { Textarea } from "@/shared/ui/textarea"
import { LASTING_TOAST, toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

type SemanticKey = keyof ChromeTheme["semanticColors"]

const VARIANT_NAMES: Record<ThemeVariant, string> = { light: "Light", dark: "Dark" }

/** The semantic colours, as the user knows them. */
const SEMANTIC_ROWS: readonly { key: SemanticKey; title: string; description: string }[] = [
  { key: "diffAdded", title: "Success", description: "Done states and added lines" },
  { key: "diffRemoved", title: "Error", description: "Failures, removals and destructive actions" },
  { key: "skill", title: "Skill", description: "Skill tags and mentions" },
]

/** A colour pair as it will be written, and what had to move for the page text to stay readable. */
interface Lifted {
  /** What was typed or imported: the value the field's owner meant. */
  typed: string
  surface: string
  /** The ink actually written, at the floor. */
  ink: string
  /** How far apart the typed pair was, which is why it moved. */
  ratio: number
}

/** The pair a person reads, held to AA the way `readableInk` holds the derivation to it. */
function liftInk(
  colors: ChromeTheme,
  variant: ThemeVariant,
): { colors: ChromeTheme; lifted: Lifted | null } {
  const ink = readableInk(colors, variant)

  if (ink === colors.ink) return { colors, lifted: null }

  return {
    colors: { ...colors, ink },
    lifted: {
      typed: colors.ink,
      surface: colors.surface,
      ink,
      ratio: hexContrast(colors.ink, colors.surface),
    },
  }
}

/** A colour picker beside its hex value; a typed value applies once it is a full `#rrggbb`. */
function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <div className="flex items-center gap-2">
      <ColorPicker label={label} value={value} onChange={onChange} />
      <Input
        value={draft ?? value}
        aria-label={`${label} hex value`}
        spellCheck={false}
        className="w-24 font-mono text-xs"
        onChange={(event) => {
          const next = event.target.value.trim()

          setDraft(next)

          if (isHexColor(next)) onChange(next.toLowerCase())
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  )
}

/** Pastes a theme someone shared (`codex-theme-v1:…`) into the variant it was made for. */
function ImportThemeDialog({
  open,
  onOpenChange,
  onImport,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImport: (variant: ThemeVariant, theme: VariantTheme) => void
}) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit() {
    const parsed = parseThemeShareString(text)

    if ("error" in parsed) {
      setError(parsed.error)

      return
    }

    onImport(parsed.variant, parsed.theme)
    setText("")
    setError(null)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import a theme</DialogTitle>
          <DialogDescription>
            Paste a theme copied from Vex or the Codex app. It replaces your light or dark colors,
            whichever it was made for.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          rows={5}
          spellCheck={false}
          placeholder="codex-theme-v1:{…}"
          aria-label="Theme to import"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "theme-import-error" : undefined}
          className="font-mono text-xs"
          onChange={(event) => {
            setText(event.target.value)
            setError(null)
          }}
        />
        {error ? (
          <p id="theme-import-error" role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!text.trim()} onClick={submit}>
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * One variant's five colours: accent, background, text, contrast and the semantic hues. Every other
 * colour derives from these, so an edit here is the whole customisation surface.
 */
export function ThemeColorsEditor() {
  const { theme } = useTheme()
  const { colors, setColors } = useThemeColors()

  const [variant, setVariant] = useState<ThemeVariant>(() => shownVariant(theme))
  const [importing, setImporting] = useState(false)
  const [lifted, setLifted] = useState<Lifted | null>(null)

  const choice = colors[variant]
  const shown = variantColors(choice, variant)
  const preset = ALL_PRESETS.find((candidate) => candidate.id === choice.preset)

  const offScreen = shownVariant(theme) !== variant

  function update(variantToSet: ThemeVariant, next: VariantTheme) {
    setColors({ ...colors, [variantToSet]: next })
  }

  /** An edit stays with the look it was made under, so another look does not lose it. */
  function edit(patch: Partial<ChromeTheme>) {
    const next = liftInk({ ...shown, ...patch }, variant)

    setLifted(next.lifted)
    update(variant, {
      ...withColors(choice.preset, next.colors, variant),
      custom: choice.custom,
    })
  }

  /** Drops this look's edits, with an Undo that puts them back. */
  function reset() {
    const previous = choice
    const resetVariant = variant
    const custom = { ...choice.custom }

    delete custom[choice.preset]
    setLifted(null)
    update(resetVariant, { preset: choice.preset, colors: null, custom })
    toast.success(
      `${VARIANT_NAMES[resetVariant]} colours reset to ${preset?.label ?? "the preset"}`,
      {
        duration: LASTING_TOAST,
        action: { label: "Undo", onClick: () => update(resetVariant, previous) },
      },
    )
  }

  function editSemantic(key: SemanticKey, value: string) {
    edit({ semanticColors: { ...shown.semanticColors, [key]: value } })
  }

  async function copy() {
    const copied = await navigator.clipboard.writeText(themeShareString(choice, variant)).then(
      () => true,
      () => false,
    )

    if (copied) toast.success(`${VARIANT_NAMES[variant]} theme copied`)
    else toast.error("Could not copy the theme. Try again.", { duration: LASTING_TOAST })
  }

  function imported(importedVariant: ThemeVariant, next: VariantTheme) {
    const legible = liftInk(variantColors(next, importedVariant), importedVariant)

    setLifted(legible.lifted)
    update(importedVariant, {
      ...next,
      colors: legible.lifted ? legible.colors : next.colors,
      custom: colors[importedVariant].custom,
    })
    setVariant(importedVariant)
    toast.success(`${VARIANT_NAMES[importedVariant]} theme imported`)
  }

  return (
    <SettingsSection
      title="Colors"
      action={
        <>
          <SegmentedControl
            value={variant}
            aria-label="Theme to edit"
            onValueChange={(next) => {
              if (next === "light" || next === "dark") setVariant(next)
            }}
          >
            <SegmentedControlItem value="light">Light</SegmentedControlItem>
            <SegmentedControlItem value="dark">Dark</SegmentedControlItem>
          </SegmentedControl>
          <DropdownMenu>
            <IconTooltip label="More theme actions">
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon-sm" className="rounded-md" />}
              >
                <MoreHorizontal aria-hidden="true" />
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => void copy()}>
                <Copy aria-hidden="true" /> Copy theme
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setImporting(true)}>
                <Download aria-hidden="true" /> Import theme…
              </DropdownMenuItem>
              {choice.colors ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={reset}>
                    <RotateCcw aria-hidden="true" /> Reset to preset
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      <SettingsCard>
        <SettingsRow
          title="Look"
          description={`Based on ${preset?.label ?? "Vex"}; choose another look above.`}
        />
        <SettingsRow
          title="Accent"
          description="Links, focus rings and highlights"
          control={
            <ColorField
              label="Accent"
              value={shown.accent}
              onChange={(accent) => edit({ accent })}
            />
          }
        />
        <SettingsRow
          title="Background"
          description="The window and its panels derive from it"
          control={
            <ColorField
              label="Background"
              value={shown.surface}
              onChange={(surface) => edit({ surface })}
            />
          }
        />
        <SettingsRow
          title="Text"
          description="Body text; secondary text and borders are shades of it"
          control={<ColorField label="Text" value={shown.ink} onChange={(ink) => edit({ ink })} />}
        />
        <SettingsRow
          title="Contrast"
          description="How far borders, panels and secondary text stand apart"
          control={
            <div className="flex w-44 items-center gap-3">
              <Slider
                value={shown.contrast}
                min={0}
                max={100}
                aria-label="Contrast"
                valueText={`${shown.contrast}`}
                onValueChange={(contrast) => edit({ contrast })}
                className="flex-1"
              />
              <span className="w-7 text-right text-xs text-muted-foreground tabular-nums">
                {shown.contrast}
              </span>
            </div>
          }
        />
        {SEMANTIC_ROWS.map((row) => (
          <SettingsRow
            key={row.key}
            title={row.title}
            description={row.description}
            control={
              <ColorField
                label={row.title}
                value={shown.semanticColors[row.key]}
                onChange={(value) => editSemantic(row.key, value)}
              />
            }
          />
        ))}
      </SettingsCard>
      {lifted ? (
        <output className="block px-1 text-xs text-muted-foreground">
          Text moved to <code className="font-mono">{lifted.ink}</code>: {lifted.typed} on{" "}
          {lifted.surface} reads at {lifted.ratio.toFixed(2)}:1, and text needs 4.5:1.
        </output>
      ) : null}
      {offScreen ? (
        <p className="px-1 text-xs text-muted-foreground">
          You are editing the {variant} theme; choose {VARIANT_NAMES[variant]} above to see it.
        </p>
      ) : null}
      <ImportThemeDialog open={importing} onOpenChange={setImporting} onImport={imported} />
    </SettingsSection>
  )
}
