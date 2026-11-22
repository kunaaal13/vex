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
        description="Standing rules for all bots, saved from chats or added here."
      />
      <StandingPermissionsPanel userId={userId} />
    </>
  )
}
