import { cn } from "cn"
import { Check, Monitor, Moon, Sun } from "lucide-react"

import { useTheme } from "@/shared/hooks/use-theme"
import { type Theme, THEME_NAMES, THEMES } from "@/shared/lib/theme"
import { SettingsSection } from "@/shared/ui/settings-panel"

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

/** How Kriya looks on this device: follow the OS, or always light or dark. */
export function AppearancePage() {
  const { theme, setTheme } = useTheme()

  return (
    <>
      <SettingsHeader title="Appearance" description="How Kriya looks on this device." />
      <SettingsSection title="Theme">
        <fieldset className="grid grid-cols-3 gap-3">
          <legend className="sr-only">Theme</legend>
          {THEMES.map((option) => {
            const Icon = THEME_ICON[option]
            const selected = option === theme

            return (
              <label key={option} className="grid cursor-pointer gap-2">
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
        <p className="px-1 pt-1 text-xs text-muted-foreground">
          System follows your computer&apos;s light or dark setting.
        </p>
      </SettingsSection>
      <ThemeColorsEditor />
    </>
  )
}
