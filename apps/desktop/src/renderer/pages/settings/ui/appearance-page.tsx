import { cn } from "cn"
import { useSyncExternalStore } from "react"

import { useNextPromptSetting } from "@/shared/hooks/use-next-prompt-setting"
import { useTheme } from "@/shared/hooks/use-theme"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import {
  APP_ICONS,
  APP_ICON_ORDER,
  chooseAppIcon,
  currentAppIcon,
  subscribeAppIcon,
} from "@/shared/lib/app-icon"
import {
  CODE_THEMES,
  chooseCodeTheme,
  type CodeThemeId,
  currentCodeTheme,
  subscribeCodeTheme,
} from "@/shared/lib/code-theme"
import { desktopBridge } from "@/shared/lib/desktop"
import { type Theme, THEME_NAMES, THEMES } from "@/shared/lib/theme"
import { CodeDiff, diffOfTexts } from "@/shared/ui/code-diff"
import { Check, ChevronDown, Monitor, Moon, Sun } from "@/shared/ui/icons"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Slider } from "@/shared/ui/slider"
import { Switch } from "@/shared/ui/switch"

import { SettingsHeader } from "./settings-layout"
import { ThemeColorsEditor } from "./theme-colors-editor"

const THEME_ICON: Record<Theme, typeof Sun> = { system: Monitor, light: Sun, dark: Moon }

/** A tiny app window in one scheme: sidebar, two chat lines and a composer. */
function WindowSketch({ dark }: { dark: boolean }) {
  return (
    <div
      className={cn("flex h-full w-full overflow-hidden", dark ? "bg-[#111111]" : "bg-[#fafafa]")}
    >
      <div className={cn("w-1/4 space-y-1.5 p-2", dark ? "bg-[#181818]" : "bg-white")}>
        <div className="size-2.5 rounded-sm bg-[#e8743b]" />
        <div className={cn("h-1.5 w-4/5 rounded-full", dark ? "bg-white/15" : "bg-black/10")} />
        <div className={cn("h-1.5 w-3/5 rounded-full", dark ? "bg-white/10" : "bg-black/8")} />
      </div>
      <div className="flex flex-1 flex-col justify-end gap-1.5 p-2">
        <div
          className={cn("ml-auto h-2 w-1/2 rounded-full", dark ? "bg-white/15" : "bg-black/10")}
        />
        <div className={cn("h-2 w-3/4 rounded-full", dark ? "bg-white/25" : "bg-black/20")} />
        <div
          className={cn(
            "mt-1 h-4 rounded-full border",
            dark ? "border-white/10 bg-white/5" : "border-black/10 bg-white",
          )}
        />
      </div>
    </div>
  )
}

/** System shows both halves: light on the left, dark on the right. */
function ThemePreview({ theme }: { theme: Theme }) {
  if (theme === "light") return <WindowSketch dark={false} />

  if (theme === "dark") return <WindowSketch dark />

  return (
    <div className="relative h-full w-full">
      <WindowSketch dark={false} />
      <div className="absolute inset-0 [clip-path:polygon(55%_0,100%_0,100%_100%,45%_100%)]">
        <WindowSketch dark />
      </div>
    </div>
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

const APP_ICON_ITEMS = APP_ICON_ORDER.map((value) => ({
  value,
  name: APP_ICONS[value].name,
  image: APP_ICONS[value].image,
}))

/** The Dock icon: the happy bot on one of four tiles, like a Mac app's alternate icons. */
function AppIconSection() {
  const icon = useSyncExternalStore(subscribeAppIcon, currentAppIcon)

  return (
    <SettingsSection title="App Icon">
      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">App icon</legend>
        {APP_ICON_ITEMS.map((item) => {
          const selected = item.value === icon

          return (
            <label
              key={item.value}
              className="relative grid cursor-pointer justify-items-center gap-2"
            >
              <input
                type="radio"
                name="app-icon"
                value={item.value}
                checked={selected}
                onChange={() => chooseAppIcon(item.value)}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "grid size-24 place-items-center rounded-2xl border transition-[border-color,box-shadow] peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                  selected
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border hover:border-foreground/25",
                )}
              >
                <img src={item.image} alt="" className="size-16 drop-shadow-sm" draggable={false} />
              </span>
              <span
                className={cn(
                  "flex items-center gap-1.5 text-md",
                  selected ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {selected ? (
                  <span className="grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-2.5" aria-hidden="true" />
                  </span>
                ) : null}
                {item.name}
              </span>
            </label>
          )
        })}
      </fieldset>
      <p className="px-1 pt-1 text-xs text-muted-foreground">
        Shown in the Dock and the app switcher while Vex runs.
      </p>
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

/** How Vex looks on this device: follow the OS, or always light or dark. */
export function AppearancePage() {
  const { theme, setTheme } = useTheme()

  return (
    <>
      <SettingsHeader title="Appearance" />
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
                    "relative block aspect-[16/10] overflow-hidden rounded-xl border transition-[border-color,box-shadow] peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                    selected
                      ? "border-primary ring-2 ring-primary/30"
                      : "border-border hover:border-foreground/25",
                  )}
                >
                  <ThemePreview theme={option} />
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
      </SettingsSection>
      <details className="group mt-8">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between rounded-md px-1 text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          More appearance options
          <ChevronDown
            className="size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>
        <ThemeColorsEditor />
        {desktopBridge()?.platform === "darwin" ? <WindowGlassSection /> : null}
        <CodeThemeSection />
        <ComposerSection />
      </details>
      {desktopBridge()?.platform === "darwin" ? <AppIconSection /> : null}
    </>
  )
}
