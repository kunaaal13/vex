import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import { RoomForm } from "./room-form"

/** Create a room: name it and pick the bots that share it. */
export function NewRoomPage() {
  const navigate = useNavigate()
  const { userId, actions } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  // Vector sets things up; it does not join rooms.
  const memberBots = bots.data?.filter((bot) => bot.kind === "bot") ?? []

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody width="form" className="grid gap-8">
        <PageHeader
          align="center"
          spaceAfter="none"
          title="New room"
          description="Chat with several bots in one place."
        />
        {bots.data === undefined && bots.isError ? (
          <ErrorState
            message="Could not load bots."
            retrying={bots.isFetching}
            onRetry={() => void bots.refetch()}
          />
        ) : bots.data === undefined ? (
          <LoadingState>Loading bots…</LoadingState>
        ) : memberBots.length === 0 ? (
          <EmptyState
            title="No bots yet"
            description="A room needs at least one bot."
            action={
              <Button variant="outline" size="sm" render={<Link to="/bots/new" />}>
                New bot
              </Button>
            }
          />
        ) : (
          <RoomForm
            placement="page"
            bots={memberBots}
            initial={{ name: "", botIds: [] }}
            submitLabel="Create room"
            successMessage="Room created"
            onSubmit={async (input) => {
              const room = await actions.createRoom(input)

              await navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
            }}
          />
        )}
      </PageBody>
    </main>
  )
}
