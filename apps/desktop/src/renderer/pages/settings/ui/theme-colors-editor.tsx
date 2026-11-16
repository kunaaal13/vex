import { useState } from "react"

import { useTheme } from "@/shared/hooks/use-theme"
import { useThemeColors } from "@/shared/hooks/use-theme-colors"
import { shownVariant } from "@/shared/lib/theme"
import {
  type ChromeTheme,
  isHexColor,
  parseThemeShareString,
  presetsFor,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Slider } from "@/shared/ui/slider"
import { Textarea } from "@/shared/ui/textarea"
import { toast } from "@/shared/ui/toast"

type SemanticKey = keyof ChromeTheme["semanticColors"]

const VARIANT_NAMES: Record<ThemeVariant, string> = { light: "Light", dark: "Dark" }

/** The semantic colours, as the user knows them. */
const SEMANTIC_ROWS: readonly { key: SemanticKey; title: string; description: string }[] = [
  { key: "diffAdded", title: "Success", description: "Done states and added lines" },
  { key: "diffRemoved", title: "Error", description: "Failures, removals and destructive actions" },
  { key: "skill", title: "Skill", description: "Skill tags and mentions" },
]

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

/** A preset's name after a swatch of its background with its accent dot. */
function PresetLabel({ label, colors }: { label: string; colors: ChromeTheme }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-grid size-4 shrink-0 place-items-center rounded-sm border border-border"
        style={{ backgroundColor: colors.surface }}
      >
        <span className="size-1.5 rounded-full" style={{ backgroundColor: colors.accent }} />
      </span>
      {label}
    </span>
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
 * The colours of the light and dark themes: a preset, then its accent, background, text,
 * contrast and semantic colours. Every other colour in the app derives from these.
 */
export function ThemeColorsEditor() {
  const { theme } = useTheme()
  const { colors, setColors } = useThemeColors()

  const [variant, setVariant] = useState<ThemeVariant>(() => shownVariant(theme))
  const [importing, setImporting] = useState(false)

  const choice = colors[variant]
  const shown = variantColors(choice, variant)
  const presets = presetsFor(variant)

  const items = presets.map((preset) => ({
    value: preset.id,
    label: (
      <PresetLabel
        label={preset.label}
        colors={variantColors({ preset: preset.id, colors: null }, variant)}
      />
    ),
  }))

  const offScreen = shownVariant(theme) !== variant

  function update(variantToSet: ThemeVariant, next: VariantTheme) {
    setColors({ ...colors, [variantToSet]: next })
  }

  function edit(patch: Partial<ChromeTheme>) {
    update(variant, withColors(choice.preset, { ...shown, ...patch }, variant))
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
    else toast.error("Could not copy the theme. Try again.")
  }

  function imported(importedVariant: ThemeVariant, next: VariantTheme) {
    update(importedVariant, next)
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
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Theme actions" />}
            >
              <MoreHorizontal aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => void copy()}>
                <Copy aria-hidden="true" /> Copy theme
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setImporting(true)}>
                <Download aria-hidden="true" /> Import theme
              </DropdownMenuItem>
              {choice.colors ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => update(variant, { preset: choice.preset, colors: null })}
                  >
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
          title="Preset"
          description={
            choice.colors
              ? "Changed from this preset. Reset to go back to it."
              : "A starting palette; change any color below."
          }
          control={
            <Select
              value={choice.preset}
              items={items}
              onValueChange={(next) => {
                if (presets.some((preset) => preset.id === next)) {
                  update(variant, { preset: String(next), colors: null })
                }
              }}
            >
              <SelectTrigger className="w-44" aria-label="Preset">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {presets.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    <PresetLabel
                      label={preset.label}
                      colors={variantColors({ preset: preset.id, colors: null }, variant)}
                    />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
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
      {offScreen ? (
        <p className="px-1 text-xs text-muted-foreground">
          You are editing the {variant} theme; choose {VARIANT_NAMES[variant]} above to see it.
        </p>
      ) : null}
      <ImportThemeDialog open={importing} onOpenChange={setImporting} onImport={imported} />
    </SettingsSection>
  )
}
