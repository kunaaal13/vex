import { StandingPermissionsPanel } from "@/features/standing-permissions"
import { useHubActions } from "@/shared/api/hub"

import { SettingsHeader } from "./settings-layout"

/** Global standing permissions page for everyday allow/never rules across all assistants. */
export function PermissionsPage() {
  const { userId } = useHubActions()

  return (
    <>
      <SettingsHeader
        title="Permissions"
        description="Plain-English rules saved from your chats or added here. Assistants ask you naturally before doing anything risky unless a rule covers it."
      />
      <StandingPermissionsPanel userId={userId} />
    </>
  )
}
