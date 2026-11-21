import { cn } from "cn"
import { useSyncExternalStore, type CSSProperties } from "react"

import { useAppearance } from "@/shared/hooks/use-appearance"
import {
  BACKGROUND_STYLES,
  BACKGROUND_STYLE_NAMES,
  type BackgroundStyle,
  useBackgroundStyle,
} from "@/shared/hooks/use-background-style"
import { useNextPromptSetting } from "@/shared/hooks/use-next-prompt-setting"
import { useTheme } from "@/shared/hooks/use-theme"
import { useThemeColors } from "@/shared/hooks/use-theme-colors"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import {
  CODE_THEMES,
  chooseCodeTheme,
  type CodeThemeId,
  currentCodeTheme,
  DEFAULT_CODE_THEME,
  subscribeCodeTheme,
} from "@/shared/lib/code-theme"
import { desktopBridge } from "@/shared/lib/desktop"
import { chooseTheme, type Theme, THEME_NAMES, THEMES } from "@/shared/lib/theme"
import {
  ALL_PRESETS,
  DEFAULT_PRESET,
  deriveVariables,
  type ChromeTheme,
  isLookEdited,
  lookColors,
  type ThemeVariant,
  variantColors,
  type VariantTheme,
  withPreset,
} from "@/shared/lib/theme-tokens"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { CodeDiff, diffOfTexts } from "@/shared/ui/code-diff"
import { TextureSample } from "@/shared/ui/effects/ambient-background"
import { Check, ChevronDown, Monitor, Moon, Sun } from "@/shared/ui/icons"
import { PageHeader } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Slider } from "@/shared/ui/slider"
import { Switch } from "@/shared/ui/switch"

import { ThemeColorsEditor } from "./theme-colors-editor"

const THEME_ICON: Record<Theme, typeof Sun> = { system: Monitor, light: Sun, dark: Moon }

/**
 * A miniature Vex window drawn with real tokens: the rail with its rows, a raised card, a message
 * and the composer. It carries the colours it previews as custom properties, so the same class
 * names the app uses draw it, and a look is checked before it is applied.
 */
function LookPreview({
  colors,
  variant,
  texture,
}: {
  colors: ChromeTheme
  variant: ThemeVariant
  texture?: BackgroundStyle
}) {
  // The custom-property keys make the look's variables a valid style with no assertion.
  const variables: CSSProperties & Record<`--${string}`, string> = deriveVariables(colors, variant)

  return (
    <div
      aria-hidden="true"
      style={variables}
      className="grid h-full w-full grid-cols-[30%_1fr] bg-background text-foreground"
    >
      <div className="flex flex-col gap-1.5 border-r border-border p-1.5">
        <span className="mb-0.5 size-1.5 rounded-full bg-brand" />
        <span className="h-1 w-full rounded-full bg-accent" />
        <span className="h-1 w-4/5 rounded-full bg-border" />
        <span className="h-1 w-3/5 rounded-full bg-border" />
        <span className="h-1 w-4/5 rounded-full bg-border" />
      </div>
      <div className="relative flex flex-col justify-end gap-1.5 overflow-hidden p-1.5">
        {texture ? <TextureSample style={texture} className="opacity-70" /> : null}
        <span className="relative ms-auto h-2.5 w-1/2 rounded-md bg-user-message" />
        <span className="relative me-auto h-2.5 w-2/3 rounded-md bg-card ring-1 ring-border" />
        <span className="relative mt-0.5 flex h-4 items-center rounded-full border border-input bg-background px-1">
          <span className="ms-auto size-2 rounded-full bg-primary" />
        </span>
      </div>
    </div>
  )
}

/** Whether this look is the one in force, in both variants. */
function isChosen(colors: Record<ThemeVariant, { preset: string }>, id: string): boolean {
  return colors.light.preset === id && colors.dark.preset === id
}

function restoreDefaultColors(theme: VariantTheme): VariantTheme {
  const next = withPreset(theme, DEFAULT_PRESET.id)

  delete next.custom[DEFAULT_PRESET.id]

  return { ...next, colors: null }
}

/** How Vex looks: follow the OS, or always light or dark. */
function ThemeSection({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const { colors } = useThemeColors()
  const shown = useAppearance()

  /** One variant's window, in the look that is already chosen and the colours it shows. */
  const preview = (variant: ThemeVariant) => (
    <LookPreview colors={variantColors(colors[variant], variant)} variant={variant} />
  )

  return (
    <SettingsSection title="Theme">
      <fieldset className="grid grid-cols-3 gap-3">
        <legend className="sr-only">Theme</legend>
        {THEMES.map((option) => {
          const Icon = THEME_ICON[option]
          const selected = option === theme

          return (
            <label key={option} className="relative grid cursor-pointer gap-2">
              <input
                type="radio"
                name="theme"
                value={option}
                checked={selected}
                onChange={() => setTheme(option)}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "relative block aspect-[16/10] overflow-hidden rounded-xl border transition-[border-color] peer-focus-visible:focus-ring",
                  // The chosen tile is marked by a full-ink edge and the check, not a second ring
                  // that reads as focus.
                  selected ? "border-foreground" : "border-border hover:border-control-edge",
                )}
              >
                {option === "system" ? (
                  <div className="relative h-full w-full">
                    {preview(shown)}
                    <div className="absolute inset-0 [clip-path:polygon(55%_0,100%_0,100%_100%,45%_100%)]">
                      {preview(shown === "light" ? "dark" : "light")}
                    </div>
                  </div>
                ) : (
                  preview(option)
                )}
                {selected ? (
                  <span className="absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                ) : null}
              </span>
              <span
                className={cn(
                  "flex items-center gap-1.5 px-0.5 text-md",
                  selected ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {THEME_NAMES[option]}
              </span>
            </label>
          )
        })}
      </fieldset>
      <p className="pt-1 text-xs text-muted-foreground">
        System follows this computer&apos;s light or dark setting.
      </p>
    </SettingsSection>
  )
}

/** The curated looks, one click each, plus the texture every look shares. */
function StyleSection() {
  const alert = useAlert()
  const { colors, setColors } = useThemeColors()
  const shown = useAppearance()
  const [texture, setTexture] = useBackgroundStyle()

  /** One click: both variants take the look, keep the edits they had for it, and code follows. */
  function choose(id: string) {
    setColors({ light: withPreset(colors.light, id), dark: withPreset(colors.dark, id) })
    chooseCodeTheme(ALL_PRESETS.find((preset) => preset.id === id)?.code ?? DEFAULT_CODE_THEME)
  }

  async function restoreDefaults() {
    const restore = await alert.confirm({
      title: "Restore the default appearance?",
      description:
        "Theme, look, texture and code theme go back to Vex's defaults, and your edits to the Vex look are lost.",
      confirmLabel: "Restore defaults",
      destructive: true,
    })

    if (!restore) return

    setColors({
      light: restoreDefaultColors(colors.light),
      dark: restoreDefaultColors(colors.dark),
    })
    chooseTheme("system")
    chooseCodeTheme(DEFAULT_CODE_THEME)
    setTexture("dots")
  }

  return (
    <SettingsSection
      title="Style"
      action={
        <Button variant="outline" size="sm" onClick={() => void restoreDefaults()}>
          Restore defaults…
        </Button>
      }
    >
      <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <legend className="sr-only">Look</legend>
        {ALL_PRESETS.map((preset) => {
          const selected = isChosen(colors, preset.id)
          const shownChoice = colors[shown]
          const edited = isLookEdited(shownChoice, preset.id)

          return (
            <label key={preset.id} className="relative grid cursor-pointer gap-2">
              <input
                type="radio"
                name="look"
                value={preset.id}
                checked={selected}
                onChange={() => choose(preset.id)}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "relative block aspect-[16/10] overflow-hidden rounded-xl border transition-[border-color] peer-focus-visible:focus-ring",
                  // The chosen tile is marked by a full-ink edge and the check, not a second ring
                  // that reads as focus.
                  selected ? "border-foreground" : "border-border hover:border-control-edge",
                )}
              >
                <LookPreview
                  colors={lookColors(shownChoice, preset.id, shown)}
                  variant={shown}
                  texture={texture}
                />
                {selected ? (
                  <span className="absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                ) : null}
              </span>
              <span
                className={cn(
                  "px-0.5 text-md",
                  selected ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {preset.label}
                {edited ? <span className="text-muted-foreground"> · edited</span> : null}
              </span>
            </label>
          )
        })}
      </fieldset>
      <SettingsCard>
        <div className="grid gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-md font-medium text-foreground">Texture</span>
            <SegmentedControl
              aria-label="Texture"
              value={texture}
              onValueChange={(value) => setTexture(value)}
            >
              {BACKGROUND_STYLES.map((style) => (
                <SegmentedControlItem key={style} value={style}>
                  {BACKGROUND_STYLE_NAMES[style]}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>
          <div className="relative h-22 overflow-hidden rounded-md border border-border bg-background">
            <TextureSample style={texture} />
          </div>
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** A slider with its value printed beside it. */
function ValueSlider({
  label,
  value,
  min,
  max,
  unit,
  disabled = false,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  unit: string
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <div className="flex w-52 items-center gap-3">
      <Slider
        value={value}
        min={min}
        max={max}
        aria-label={label}
        disabled={disabled}
        valueText={`${value}${unit}`}
        onValueChange={onChange}
        className="flex-1"
      />
      <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">
        {value}
        {unit}
      </span>
    </div>
  )
}

/** The Mac window's glass: how solid its surfaces are and how much the desktop behind blurs. */
function WindowGlassSection() {
  const { glass, setGlass } = useWindowGlass()

  return (
    <SettingsSection title="Window">
      <SettingsCard>
        <SettingsRow
          title="Background"
          control={
            <SegmentedControl
              aria-label="Window background"
              value={glass.enabled ? "translucent" : "solid"}
              onValueChange={(value) => setGlass({ ...glass, enabled: value === "translucent" })}
            >
              <SegmentedControlItem value="solid">Solid</SegmentedControlItem>
              <SegmentedControlItem value="translucent">Translucent</SegmentedControlItem>
            </SegmentedControl>
          }
        />
        {glass.enabled ? (
          <>
            <SettingsRow
              title="Sidebar only"
              description="Keep the page solid; only the sidebar is see-through"
              control={
                <Switch
                  aria-label="Sidebar only"
                  checked={glass.sidebarOnly}
                  onCheckedChange={(sidebarOnly) => setGlass({ ...glass, sidebarOnly })}
                />
              }
            />
            <SettingsRow
              title="Opacity"
              description="How solid the window is; lower lets the desktop show through"
              control={
                <ValueSlider
                  label="Opacity"
                  value={glass.opacity}
                  min={50}
                  max={100}
                  unit="%"
                  onChange={(opacity) => setGlass({ ...glass, opacity })}
                />
              }
            />
            <SettingsRow
              title="Blur"
              description="How much the desktop behind the window is blurred"
              control={
                <ValueSlider
                  label="Blur"
                  value={glass.blur}
                  min={0}
                  max={64}
                  unit=""
                  onChange={(blur) => setGlass({ ...glass, blur })}
                />
              }
            />
          </>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  )
}

const CODE_THEME_ITEMS = Object.entries(CODE_THEMES).map(([value, theme]) => ({
  value,
  label: theme.name,
}))

const isCodeThemeId = (value: unknown): value is CodeThemeId =>
  CODE_THEME_ITEMS.some((item) => item.value === value)

/** A small change to preview a code theme on: a function edited, a line added. */
const SAMPLE = diffOfTexts(
  "greet.ts",
  `export function greet(name: string) {\n  return "Hello " + name\n}\n`,
  `export function greet(name: string, excited = false) {\n  const line = \`Hello, \${name}\`\n  return excited ? line + "!" : line\n}\n`,
)

/** The syntax colours of diffs and chat code, with a live preview in the current scheme. */
function CodeThemeSection() {
  const codeTheme = useSyncExternalStore(subscribeCodeTheme, currentCodeTheme)

  return (
    <SettingsSection title="Code">
      <SettingsCard>
        <SettingsRow
          title="Code theme"
          description="Colours for code in chats and for file changes; light and dark follow the theme"
          control={
            <Select
              value={codeTheme}
              items={CODE_THEME_ITEMS}
              onValueChange={(next) => {
                if (isCodeThemeId(next)) chooseCodeTheme(next)
              }}
            >
              <SelectTrigger className="w-52" aria-label="Code theme">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CODE_THEME_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <div className="px-4 pb-4">
          <div className="overflow-hidden rounded-lg border border-border-light">
            <CodeDiff fileDiff={SAMPLE} />
          </div>
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** The composer: whether it suggests a next prompt after a reply. */
function ComposerSection() {
  const [suggest, setSuggest] = useNextPromptSetting()

  return (
    <SettingsSection title="Composer">
      <SettingsCard>
        <SettingsRow
          title="Suggest a next prompt"
          description="After a reply, show a likely next message in grey; Tab or → takes it"
          control={
            <Switch
              aria-label="Suggest a next prompt"
              checked={suggest}
              onCheckedChange={setSuggest}
            />
          }
        />
      </SettingsCard>
    </SettingsSection>
  )
}

/** How Vex looks on this device: the look, its texture, and the colours behind both. */
export function AppearancePage() {
  const { theme, setTheme } = useTheme()

  return (
    <>
      <PageHeader
        title="Appearance"
        description="How Vex looks on this computer. Pick a theme, then a look; advanced colour work is below."
      />
      <ThemeSection theme={theme} setTheme={setTheme} />
      <StyleSection />
      <details className="group mt-8">
        <summary className="flex min-h-7 cursor-pointer list-none items-center justify-between text-sm font-medium text-foreground outline-none focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
          Colour and device options
          <ChevronDown
            className="size-4 text-muted-foreground transition-[rotate] group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>
        <ThemeColorsEditor />
        {desktopBridge()?.platform === "darwin" ? <WindowGlassSection /> : null}
        <CodeThemeSection />
        <ComposerSection />
      </details>
    </>
  )
}
