import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"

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
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto grid w-full max-w-xl gap-6 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <PageHeader
          spaceAfter="none"
          title="New room"
          description="Chat with several bots in one place."
        />
        {bots.data === undefined && bots.isError ? (
          <div role="alert" className="grid justify-items-center gap-2 text-md text-destructive">
            <p>Could not load bots.</p>
            <Button variant="outline" onClick={() => void bots.refetch()}>
              Try again
            </Button>
          </div>
        ) : bots.data === undefined ? (
          <Delayed>
            <p className="text-center text-md text-muted-foreground">Loading bots…</p>
          </Delayed>
        ) : memberBots.length === 0 ? (
          <SettingsEmptyState>
            <p>
              A room needs at least one bot.{" "}
              <Link to="/bots/gallery" className={QUIET_LINK}>
                Add a bot
              </Link>{" "}
              first.
            </p>
          </SettingsEmptyState>
        ) : (
          <RoomForm
            placement="page"
            bots={memberBots}
            initial={{ name: "", botIds: [] }}
            submitLabel="Create room"
            onSubmit={async (input) => {
              const room = await actions.createRoom(input)

              await navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
            }}
          />
        )}
      </div>
    </main>
  )
}
