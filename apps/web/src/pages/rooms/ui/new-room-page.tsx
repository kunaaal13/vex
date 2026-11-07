import { Link, useNavigate } from "@tanstack/react-router"
import { UsersRound } from "lucide-react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"

import { RoomForm } from "./room-form"

/** Create a room: name it and pick the bots that share it. */
export function NewRoomPage() {
  const navigate = useNavigate()
  const { state, actions } = useHub()

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-xl p-4 sm:p-8">
        <Card>
          <CardHeader className="justify-items-center text-center">
            <span className="grid size-12 place-items-center rounded-full bg-secondary">
              <UsersRound className="size-6" aria-hidden="true" />
            </span>
            <CardTitle>New room</CardTitle>
            <CardDescription>
              One chat with several bots. They read each other and can hand over with @Name.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {state.bots?.length === 0 ? (
              <div className="grid justify-items-center gap-3 text-center text-sm text-muted-foreground">
                <p>Create a bot first; a room needs at least one.</p>
                <Button variant="outline" render={<Link to="/" />}>
                  New bot
                </Button>
              </div>
            ) : (
              <RoomForm
                bots={state.bots ?? []}
                initial={{ name: "", botIds: [] }}
                submitLabel="Create room"
                onSubmit={async (input) => {
                  const room = await actions.createRoom(input)

                  await navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
                }}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
