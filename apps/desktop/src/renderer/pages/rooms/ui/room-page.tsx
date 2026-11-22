import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ACCEPT } from "@vex/core/attachments/kinds"
import type { Bot } from "@vex/core/bots/schema"
import type { ChatMessage } from "@vex/core/chat/messages"
import { engineById } from "@vex/core/engines/catalog"
import type { Room, RoomMessage } from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { isNull } from "@vex/core/shared/guards"
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { HtmlViews, MessageAttachments, PendingFiles, useComposer } from "@/features/attachments"
import { ChatOutline, turnAnchor } from "@/features/chat-outline"
import { FindInChat } from "@/features/find-in-chat"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useRoom } from "@/shared/api/room"
import { useTags } from "@/shared/api/tags"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { Delayed } from "@/shared/ui/delayed"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Loader2, Settings2 } from "@/shared/ui/icons"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { RoomAvatar } from "@/shared/ui/room-avatar"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import type { Tag } from "@/shared/ui/tag"

import { LiveTurn } from "./live-turn"
import { RoomForm } from "./room-form"

/** A room: the shared chat between the user and its bots. */
export function RoomPage({ userId, roomId }: { userId: string; roomId: number }) {
  const botList = useQuery(hubQueries.bots(userId))
  const roomList = useQuery(hubQueries.rooms(userId))

  const state = { bots: botList.data ?? null, rooms: roomList.data ?? null }
  const room = state.rooms?.find((candidate) => candidate.id === roomId)

  const members = useMemo(
    () => room?.botIds.flatMap((id) => botList.data?.find((bot) => bot.id === id) ?? []) ?? [],
    [room, botList.data],
  )

  const bots = useMemo(
    () => (botList.data ?? []).filter((bot) => bot.kind === "bot"),
    [botList.data],
  )

  if ((roomList.isError && !roomList.data) || (botList.isError && !botList.data)) {
    return (
      <div role="alert" className="p-8">
        <p>{errorMessage(roomList.error ?? botList.error, "Could not load this room.")}</p>
        <Button
          onClick={() => {
            void roomList.refetch()
            void botList.refetch()
          }}
        >
          Retry
        </Button>
      </div>
    )
  }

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

  return (
    <>
      {roomList.isError || botList.isError ? (
        <div role="alert" className="px-4 text-md text-destructive">
          Could not refresh this room. Showing the last loaded data.
          <Button
            variant="ghost"
            onClick={() => {
              void roomList.refetch()
              void botList.refetch()
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}
      <RoomChat key={room.id} userId={userId} room={room} members={members} bots={bots} />
    </>
  )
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
  const {
    state,
    messages,
    outline,
    send,
    loadThrough,
    history,
    hasEarlier,
    loadEarlier,
    loadNewer,
    showLatest,
    loadingEarlier,
    historyError,
    trailError,
    retryTrail,
    loadOutline,
    setPinned,
  } = useRoom(userId, room.id)
  // Members run different models; each reads what its model can and gets a note for the rest.
  const composer = useComposer({ userId, key: `room:${room.id}`, send, accept: ACCEPT })

  const [editing, setEditing] = useState(false)
  const returningToLatest = useRef(false)

  const { files } = composer
  const working = state?.working ?? null
  const workingBot = members.find((bot) => bot.id === working?.botId)

  const memberTags = useMemo<Tag[]>(
    () =>
      members.map((bot) => ({
        kind: "bot",
        name: bot.name,
        avatar: bot.avatar,
        detail: engineById(bot.engineId)?.label.split(" (")[0] ?? bot.engineId,
      })),
    [members],
  )

  const tags = useTags({ bots: memberTags })

  const { scroller, content, atEnd, jump, release } = useStickToBottom(
    messages.length > 0 || working !== null,
  )
  const holdScroll = useKeepScrollOnPrepend(scroller, messages[0]?.id)
  const shownAsChat = useMemo(() => messages.map(roomOutlineMessage), [messages])
  const outlineAsChat = useMemo(() => outline.map(roomOutlineMessage), [outline])
  const outlineTimes = useMemo(
    () =>
      messages.map((message) => ({
        turnId: message.id,
        startedAt: message.at,
        endedAt: message.at,
        lastSeq: message.id,
        failed: message.failed,
      })),
    [messages],
  )
  const pinned = useMemo(() => new Set(state?.pinned ?? []), [state?.pinned])
  const pinAction = useActionMutation({
    mutationFn: ({ id, value }: { id: number; value: boolean }) => setPinned(id, value),
    errorMessage: "Could not update that pin",
  })
  const mutatePin = pinAction.mutate
  const togglePin = useCallback(
    (id: number) => mutatePin({ id, value: !pinned.has(id) }),
    [mutatePin, pinned],
  )

  useEffect(() => {
    if (history || !returningToLatest.current) return

    returningToLatest.current = false
    jump()
  }, [history, jump])

  function jumpToLatest() {
    if (!history) {
      showLatest()
      jump()

      return
    }

    returningToLatest.current = true
    showLatest()
  }

  function submit() {
    if (working) return

    if (history) jumpToLatest()

    void composer.submit()
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    submit()
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col" {...files.dropProps}>
      <input {...files.inputProps} />
      {files.dragging ? (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-input bg-background text-md font-medium backdrop-blur-sm">
          Drop files to attach them
        </div>
      ) : null}
      <header
        data-app-bar
        className="flex min-h-(--app-header-height) shrink-0 items-center gap-3 border-b border-app-surface-divider px-4 py-2 motion-safe:transition-[padding] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)] max-md:gap-2 max-md:ps-1.5"
      >
        <SidebarTrigger className="md:hidden" />
        <RoomAvatar avatars={members.map((bot) => bot.avatar)} size={28} />
        <div className="grid min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium" title={room.name}>
            {room.name}
          </h1>
          <p
            className="truncate text-xs text-muted-foreground"
            title={members.map((bot) => bot.name).join(", ")}
          >
            {members.map((bot) => bot.name).join(", ") || "No bots"}
            {working ? ` · ${working.name} is answering…` : ""}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          <Settings2 aria-hidden="true" />
          <span className="max-sm:sr-only">Edit room</span>
        </Button>
      </header>
      <FindInChat className="absolute top-[calc(var(--app-header-height)+0.5rem)] right-3 z-20" />

      {trailError ? (
        <div role="alert" className="flex items-center gap-2 px-4 text-md text-destructive">
          {trailError}
          <Button variant="ghost" onClick={() => void retryTrail()}>
            Retry
          </Button>
        </div>
      ) : null}
      {historyError ? (
        <div role="alert" className="px-4 text-md text-destructive">
          {historyError} Try selecting the message again.
        </div>
      ) : null}

      {messages.length === 0 && !working ? (
        <div className="grid flex-1 place-items-center p-8">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <p className="text-sm font-medium">Start the conversation</p>
            <p className="text-sm text-muted-foreground">
              Bots reply in turn. Use @ to ask one bot.
            </p>
          </div>
        </div>
      ) : (
        <div className="@container relative flex min-h-0 flex-1 flex-col">
          <section ref={scroller} className="relative flex-1 overflow-y-auto" aria-label="Room">
            <div
              ref={content}
              className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-5 py-6 pr-4 pl-12 @min-[52rem]:pl-4"
            >
              {hasEarlier ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-self-center text-muted-foreground"
                  disabled={loadingEarlier}
                  onClick={() => {
                    holdScroll()
                    void loadEarlier()
                  }}
                >
                  {loadingEarlier ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  {loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}
                </Button>
              ) : null}
              <RoomHistory messages={messages} members={members} tags={tags} />
              {history ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-self-center text-muted-foreground"
                  disabled={loadingEarlier}
                  onClick={() => {
                    release()
                    void loadNewer()
                  }}
                >
                  {loadingEarlier ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  {loadingEarlier ? "Loading newer messages…" : "Load newer messages"}
                </Button>
              ) : null}
              {!history && working && workingBot && working.threadId ? (
                <LiveTurn
                  key={`${working.botId}:${working.threadId}`}
                  bot={workingBot}
                  name={working.name}
                  threadId={working.threadId}
                  tags={tags}
                />
              ) : null}
              {!history && working && !(workingBot && working.threadId) ? (
                <Typing name={working.name} bot={workingBot ?? null} />
              ) : null}
            </div>
          </section>
          <ChatOutline
            marks="messages"
            outline={outlineAsChat}
            shown={shownAsChat}
            turnTimes={outlineTimes}
            scroller={scroller}
            atEnd={!history && atEnd}
            loading={loadingEarlier}
            pinned={pinned}
            onTogglePin={togglePin}
            onJump={release}
            onLoadThrough={loadThrough}
            onOpen={loadOutline}
          />
          <JumpToLatest
            visible={history || !atEnd}
            onJump={jumpToLatest}
            className={history ? "right-4 left-auto translate-x-0" : undefined}
          />
        </div>
      )}

      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-1.5"
          onSubmit={onSubmit}
        >
          {composer.error ? (
            <p className="text-md text-destructive" role="alert">
              {composer.error}
            </p>
          ) : null}
          <Composer
            value={composer.draft}
            onChange={composer.setDraft}
            onSubmit={submit}
            label={`Message ${room.name}`}
            placeholder={`Message ${room.name}…`}
            canSend={composer.canSend && working === null}
            attach={{
              onClick: files.openPicker,
              disabled: false,
              tooltip: "Attach files. Each bot reads what its model can.",
            }}
            onPaste={files.onPaste}
            onLongPaste={files.addPastedText}
            above={files.items.length > 0 || files.error ? <PendingFiles files={files} /> : null}
            tags={tags}
          />
        </form>
      </div>

      <EditRoomDialog
        room={room}
        bots={bots}
        members={members}
        open={editing}
        onClose={() => setEditing(false)}
      />
    </main>
  )
}

const outlineMessagesByRoomMessage = new WeakMap<RoomMessage, ChatMessage>()

/** Room lines use their stable ids as the rail's message and turn anchors. */
function roomOutlineMessage(message: RoomMessage): ChatMessage {
  const cached = outlineMessagesByRoomMessage.get(message)
  const role = message.botId === null && !message.failed ? "user" : "assistant"
  const status = message.failed ? "error" : "done"

  if (
    cached &&
    cached.turnId === message.id &&
    cached.role === role &&
    cached.text === message.text &&
    cached.status === status &&
    cached.attachments === message.attachments
  )
    return cached

  const result: ChatMessage = {
    threadId: 1,
    turnId: message.id,
    role,
    text: message.text,
    status,
    firstSeq: message.id,
    lastSeq: message.id,
    attachments: message.attachments,
  }

  outlineMessagesByRoomMessage.set(message, result)

  return result
}

const RoomHistory = memo(function RoomHistory({
  messages,
  members,
  tags,
}: {
  messages: readonly RoomMessage[]
  members: readonly Bot[]
  tags: readonly Tag[]
}) {
  const bots = new Map(members.map((bot) => [bot.id, bot]))

  return messages.map((message) => (
    <RoomLine
      key={message.id}
      message={message}
      bot={isNull(message.botId) ? null : (bots.get(message.botId) ?? null)}
      tags={tags}
    />
  ))
})

const RoomLine = memo(function RoomLine({
  message,
  bot,
  tags,
}: {
  message: RoomMessage
  bot: Bot | null
  tags: readonly Tag[]
}) {
  if (message.failed) {
    return (
      <p {...turnAnchor(message.id)} className="ml-10 text-xs text-muted-foreground italic">
        {message.text}
      </p>
    )
  }

  if (message.botId === null) {
    return (
      <div
        {...turnAnchor(message.id)}
        data-room-message-id={message.id}
        className="flex justify-end [contain-intrinsic-size:auto_6rem] [content-visibility:auto]"
      >
        <div className="grid max-w-[80%] min-w-0 gap-1 rounded-xl bg-user-message px-3.5 py-2.5">
          <MessageAttachments attachments={message.attachments} />
          {message.text ? (
            <Markdown
              variant="user"
              text={message.text}
              tags={tags}
              className="[overflow-wrap:anywhere]"
            />
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      {...turnAnchor(message.id)}
      data-room-message-id={message.id}
      className="flex gap-3 [contain-intrinsic-size:auto_6rem] [content-visibility:auto]"
    >
      {bot ? (
        <BotAvatar avatar={bot.avatar} size={28} />
      ) : (
        <span className="size-7 shrink-0 rounded-full bg-secondary" aria-hidden="true" />
      )}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="text-xs font-medium text-muted-foreground">{message.name}</p>
        <Markdown text={message.text} tags={tags} />
        <MessageAttachments attachments={message.attachments} className="mt-1" />
        <HtmlViews views={message.views} className="mt-1" />
      </div>
    </div>
  )
})

function Typing({ name, bot }: { name: string; bot: Bot | null }) {
  return (
    <output className="flex items-center gap-3" aria-live="polite">
      {bot ? <BotAvatar avatar={bot.avatar} size={28} /> : null}
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="flex gap-1" aria-hidden="true">
          <span className="size-1.5 rounded-full bg-current [animation-delay:-0.3s] motion-safe:animate-bounce" />
          <span className="size-1.5 rounded-full bg-current [animation-delay:-0.15s] motion-safe:animate-bounce" />
          <span className="size-1.5 rounded-full bg-current motion-safe:animate-bounce" />
        </span>
        {name} is answering…
      </span>
    </output>
  )
}

function EditRoomDialog({
  room,
  bots,
  members,
  open,
  onClose,
}: {
  room: Room
  bots: Bot[]
  members: Bot[]
  open: boolean
  onClose: () => void
}) {
  const alert = useAlert()
  const navigate = useNavigate()
  const { actions } = useHubActions()

  async function onDelete() {
    const remove = await alert.confirm({
      title: `Delete ${room.name}?`,
      description: "Its messages go too; the bots keep their own chats.",
      destructive: true,
      confirmLabel: "Delete room",
    })

    if (!remove) return

    await actions.deleteRoom(room.id)
    await navigate({ to: "/rooms/new" })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[min(40rem,calc(100dvh-6rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 flex-row items-center gap-3 border-b border-border-light p-5 pb-4">
          <RoomAvatar avatars={members.map((bot) => bot.avatar)} size={40} />
          <div className="grid min-w-0 gap-0.5">
            <DialogTitle>Edit room</DialogTitle>
            <DialogDescription>Update the name and bots in this conversation.</DialogDescription>
          </div>
        </DialogHeader>
        <RoomForm
          key={`${room.id}:${String(open)}`}
          bots={bots}
          initial={{ name: room.name, botIds: room.botIds }}
          submitLabel="Save room"
          onCancel={onClose}
          onSubmit={async (input) => {
            await actions.updateRoom({ roomId: room.id, ...input })
            onClose()
          }}
          aside={
            <Button variant="destructive-outline" type="button" onClick={() => void onDelete()}>
              Delete room
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
