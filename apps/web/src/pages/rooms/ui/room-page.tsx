import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Room, RoomMessage } from "@kriyabot/protocol/rooms"
import { useNavigate } from "@tanstack/react-router"
import { ArrowUp, Settings2 } from "lucide-react"
import { type FormEvent, type KeyboardEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useRoom } from "@/shared/api/room"
import { readDraft, saveDraft } from "@/shared/lib/drafts"
import { useStickToBottom } from "@/shared/lib/use-stick-to-bottom"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { Textarea } from "@/shared/ui/textarea"

import { LiveTurn } from "./live-turn"
import { RoomForm } from "./room-form"

/** A room: the shared chat between the user and its bots. */
export function RoomPage({ userId, roomId }: { userId: string; roomId: number }) {
  const { state } = useHub()
  const room = state.rooms?.find((candidate) => candidate.id === roomId)

  if (state.rooms === null) {
    return (
      <Delayed>
        <p className="p-8 text-sm text-muted-foreground">Loading…</p>
      </Delayed>
    )
  }

  if (!room) {
    return <p className="p-8 text-sm text-muted-foreground">This room no longer exists.</p>
  }

  const members = room.botIds.flatMap((id) => state.bots?.find((bot) => bot.id === id) ?? [])

  return <RoomChat userId={userId} room={room} members={members} bots={state.bots ?? []} />
}

function RoomChat({
  userId,
  room,
  members,
  bots,
}: {
  userId: string
  room: Room
  members: Bot[]
  bots: Bot[]
}) {
  const { state, error, send } = useRoom(userId, room.id)
  const draftKey = `room:${room.id}`
  const [draft, setDraftText] = useState(() => readDraft(draftKey))
  const setDraft = (text: string) => {
    setDraftText(text)
    saveDraft(draftKey, text)
  }
  const [editing, setEditing] = useState(false)
  const messages = state?.messages ?? []
  const working = state?.working ?? null
  const workingBot = members.find((bot) => bot.id === working?.botId)

  const { scroller, content, atEnd, jump } = useStickToBottom(
    messages.length > 0 || working !== null,
  )

  async function submit() {
    const text = draft.trim()

    if (!text || working) return

    setDraft("")
    await send(text)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <div className="flex -space-x-2">
          {members.slice(0, 4).map((bot) => (
            <BotAvatar
              key={bot.id}
              avatar={bot.avatar}
              size={30}
              activity={bot.id === working?.botId ? "thinking" : "idle"}
              className="rounded-full ring-2 ring-background"
            />
          ))}
        </div>
        <div className="grid min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">{room.name}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {members.map((bot) => bot.name).join(", ") || "No bots"}
            {working ? ` · ${working.name} is answering…` : ""}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          <Settings2 aria-hidden="true" />
          <span className="max-sm:sr-only">Edit room</span>
        </Button>
      </header>

      {messages.length === 0 && !working ? (
        <div className="grid flex-1 place-items-center p-8">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <h2 className="text-lg font-semibold">{room.name}</h2>
            <p className="text-sm text-muted-foreground">
              Every bot here answers in turn. Start a message with @{members[0]?.name ?? "Name"} to
              ask just one; bots hand over to each other the same way.
            </p>
          </div>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <section ref={scroller} className="relative flex-1 overflow-y-auto" aria-label="Room">
            <div ref={content} className="mx-auto grid w-full max-w-3xl gap-4 px-4 py-6">
              {messages.map((message) => (
                <RoomLine
                  key={message.id}
                  message={message}
                  bot={members.find((bot) => bot.id === message.botId) ?? null}
                />
              ))}
              {working && workingBot && working.threadId ? (
                <LiveTurn
                  key={`${working.botId}:${working.threadId}`}
                  userId={userId}
                  bot={workingBot}
                  name={working.name}
                  threadId={working.threadId}
                />
              ) : null}
              {working && !(workingBot && working.threadId) ? (
                <Typing name={working.name} bot={workingBot ?? null} />
              ) : null}
            </div>
          </section>
          <JumpToLatest visible={!atEnd} onJump={jump} />
        </div>
      )}

      <div className="px-4 pb-4">
        <form className="mx-auto grid w-full max-w-3xl gap-1.5" onSubmit={onSubmit}>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex items-end gap-2 rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/40">
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={`Message ${room.name}… (@Name asks one bot)`}
              aria-label={`Message ${room.name}`}
              rows={1}
              className="max-h-48 min-h-9 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
            <Button
              type="submit"
              size="icon"
              className="shrink-0 rounded-full"
              aria-label="Send"
              disabled={working !== null || !draft.trim()}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
          <p className="text-center text-[11px] text-muted-foreground">
            Bots ask before changing anything; answer their cards right here.
          </p>
        </form>
      </div>

      <EditRoomDialog room={room} bots={bots} open={editing} onClose={() => setEditing(false)} />
    </main>
  )
}

function RoomLine({ message, bot }: { message: RoomMessage; bot: Bot | null }) {
  if (message.failed) {
    return <p className="ml-10 text-xs text-muted-foreground italic">{message.text}</p>
  }

  if (message.botId === null) {
    return (
      <div className="flex justify-end">
        <p className="max-w-[80%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
          {message.text}
        </p>
      </div>
    )
  }

  return (
    <div className="flex gap-3">
      {bot ? (
        <BotAvatar avatar={bot.avatar} size={28} />
      ) : (
        <span className="size-7 shrink-0 rounded-full bg-muted" aria-hidden="true" />
      )}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="text-xs font-medium text-muted-foreground">{message.name}</p>
        <Markdown text={message.text} />
      </div>
    </div>
  )
}

function Typing({ name, bot }: { name: string; bot: Bot | null }) {
  return (
    <output className="flex items-center gap-3" aria-live="polite">
      {bot ? <BotAvatar avatar={bot.avatar} size={28} activity="thinking" /> : null}
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="flex gap-1" aria-hidden="true">
          <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-current" />
        </span>
        {name} is answering…
      </span>
    </output>
  )
}

function EditRoomDialog({
  room,
  bots,
  open,
  onClose,
}: {
  room: Room
  bots: Bot[]
  open: boolean
  onClose: () => void
}) {
  const alert = useAlert()
  const navigate = useNavigate()
  const { actions } = useHub()

  async function onDelete() {
    const remove = await alert.confirm({
      title: `Delete ${room.name}?`,
      description: "Its messages go too; the bots keep their own chats.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await actions.deleteRoom(room.id)
    await navigate({ to: "/rooms/new" })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit room</DialogTitle>
          <DialogDescription>Rename it or change who is in it.</DialogDescription>
        </DialogHeader>
        <RoomForm
          key={`${room.id}:${String(open)}`}
          bots={bots}
          initial={{ name: room.name, botIds: room.botIds }}
          submitLabel="Save"
          onSubmit={async (input) => {
            await actions.updateRoom({ roomId: room.id, ...input })
            onClose()
          }}
        />
        <Button
          variant="ghost"
          className="justify-self-start text-muted-foreground hover:text-destructive"
          onClick={() => void onDelete()}
        >
          Delete room
        </Button>
      </DialogContent>
    </Dialog>
  )
}
