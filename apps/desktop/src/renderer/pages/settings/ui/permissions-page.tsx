import { StandingPermissionsPanel } from "@/features/standing-permissions"
import { useHubActions } from "@/shared/api/hub"
import { PageHeader } from "@/shared/ui/page-header"

/** Global standing permissions page for everyday allow/never rules across all bots. */
export function PermissionsPage() {
  const { userId } = useHubActions()

  return (
    <>
      <PageHeader
        title="Permissions"
        description="Rules saved from your chats or added here. Bots ask before anything risky unless a rule covers it."
      />
      <StandingPermissionsPanel userId={userId} />
    </>
  )
}
