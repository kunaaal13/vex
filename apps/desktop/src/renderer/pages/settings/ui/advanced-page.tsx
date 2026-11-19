import { Link, useRouteContext } from "@tanstack/react-router"

import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useComposerMetal } from "@/shared/hooks/use-composer-metal"
import { useDesktopQuitPreference } from "@/shared/hooks/use-desktop-quit-preference"
import { desktopBridge } from "@/shared/lib/desktop"
import { SETTINGS_SECTIONS } from "@/shared/lib/settings-sections"
import { ChevronRight } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

import { SandboxCard } from "./sandbox-card"
import { SettingsHeader } from "./settings-layout"

/** The groups that only Advanced lists, in nav order. */
const ADVANCED_GROUPS = [{ group: "What bots can use", title: "Bot tools" }] as const

/** Device-wide advanced controls and technical settings. */
export function AdvancedPage() {
  const [advanced, setAdvanced] = useAdvancedMode()
  const [metal, setMetal] = useComposerMetal()
  const quit = useDesktopQuitPreference()
  const { user } = useRouteContext({ from: "/_authed" })
  const admin = user.role === "owner" || user.role === "admin"

  return (
    <>
      <SettingsHeader
        title="Advanced"
        description="Extra controls, and the settings most people never need to open."
      />
      <SettingsSection title="Preferences">
        <SettingsCard>
          <SettingsRow
            title="Advanced mode"
            description="Show more controls, and metal finishes on the orb and composer."
            control={
              <Switch aria-label="Advanced mode" checked={advanced} onCheckedChange={setAdvanced} />
            }
          />
          {desktopBridge() ? (
            <SettingsRow
              title="Ask before quitting"
              description="Show the app's own question before Vex quits. Bots that are working always ask."
              control={
                <Switch
                  aria-label="Ask before quitting"
                  checked={quit.asks}
                  onCheckedChange={quit.setAsks}
                />
              }
            />
          ) : null}
          <SettingsRow
            title="Metal composer"
            description={
              advanced
                ? "Add a metal effect to the composer."
                : "Turn on advanced mode to use this."
            }
            control={
              <Switch
                aria-label="Metal composer"
                checked={advanced && metal}
                disabled={!advanced}
                onCheckedChange={setMetal}
              />
            }
          />
        </SettingsCard>
      </SettingsSection>
      {ADVANCED_GROUPS.map(({ group, title }) => {
        const sections = SETTINGS_SECTIONS.filter(
          (section) =>
            section.group === group && section.advancedOnly && (admin || !section.adminOnly),
        )

        if (sections.length === 0) return null

        return (
          <SettingsSection key={group} title={title}>
            <SettingsCard>
              {sections.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  className="flex items-center gap-3 px-4 py-3 text-md text-foreground transition-colors hover:bg-hover focus-visible:focus-ring-inset"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">{label}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </Link>
              ))}
            </SettingsCard>
          </SettingsSection>
        )
      })}
      <SettingsSection title="Diagnostics">
        <SettingsCard>
          <SandboxCard />
        </SettingsCard>
      </SettingsSection>
    </>
  )
}
