import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"

import { RoomForm } from "./room-form"

/** Create a room: name it and pick the bots that share it. */
export function NewRoomPage() {
  const navigate = useNavigate()

  const { userId, actions } = useHubActions()

  const bots = useQuery(hubQueries.bots(userId))

  // Karta sets things up; it does not join rooms.
  const memberBots = bots.data?.filter((bot) => bot.kind === "bot") ?? []

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-xl gap-5 p-4 sm:p-8">
        <header className="grid gap-1">
          <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
            New room
          </h1>
          <p className="text-sm text-muted-foreground">
            One chat with several bots. They read each other and hand over with @Name.
          </p>
        </header>
        {memberBots.length === 0 ? (
          <SettingsEmptyState>
            A room needs at least one bot.{" "}
            <Link
              to="/bots/gallery"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Add a bot
            </Link>{" "}
            first.
          </SettingsEmptyState>
        ) : (
          <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
            <RoomForm
              bots={memberBots}
              initial={{ name: "", botIds: [] }}
              submitLabel="Create room"
              onSubmit={async (input) => {
                const room = await actions.createRoom(input)

                await navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
              }}
            />
          </div>
        )}
      </div>
    </main>
  )
}
