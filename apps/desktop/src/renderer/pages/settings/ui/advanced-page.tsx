import { Link } from "@tanstack/react-router"

import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useComposerMetal } from "@/shared/hooks/use-composer-metal"
import { ChevronRight } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

import { SETTINGS_SECTIONS, SettingsHeader } from "./settings-layout"

/** Device-wide advanced controls and technical settings. */
export function AdvancedPage() {
  const [advanced, setAdvanced] = useAdvancedMode()
  const [metal, setMetal] = useComposerMetal()

  return (
    <>
      <SettingsHeader title="Advanced" />
      <SettingsSection title="Preferences">
        <SettingsCard>
          <SettingsRow
            title="Advanced mode"
            description="Show more controls and metallic orb finishes."
            control={
              <Switch aria-label="Advanced mode" checked={advanced} onCheckedChange={setAdvanced} />
            }
          />
          <SettingsRow
            title="Metal composer"
            description="Add a metal effect around the message composer."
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
      <SettingsSection title="Technical settings">
        <SettingsCard>
          {SETTINGS_SECTIONS.flatMap(({ to, label, icon: Icon, advancedOnly }) =>
            advancedOnly
              ? [
                  <Link
                    key={to}
                    to={to}
                    className="flex min-h-14 items-center gap-3 px-4 text-md text-foreground transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                  >
                    <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                    <span className="flex-1">{label}</span>
                    <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </Link>,
                ]
              : [],
          )}
        </SettingsCard>
      </SettingsSection>
    </>
  )
}
