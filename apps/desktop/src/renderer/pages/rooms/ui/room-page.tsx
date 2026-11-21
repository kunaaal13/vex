import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { ACCEPT } from "@vex/core/attachments/kinds"
import type { Bot } from "@vex/core/bots/schema"
import type { ChatMessage } from "@vex/core/chat/messages"
import { engineById } from "@vex/core/engines/catalog"
import type { Room, RoomMessage } from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { isNull } from "@vex/core/utils/guards"
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useRoom } from "@/entities/room"
import { MessageBubble } from "@/entities/timeline"
import { HtmlViews, MessageAttachments, PendingFiles, useComposer } from "@/features/attachments"
import { ChatOutline, turnAnchor } from "@/features/chat-outline"
import { FindInChat } from "@/features/find-in-chat"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useTags } from "@/shared/api/tags"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { ConnectionStrip } from "@/shared/ui/connection-strip"
import { Delayed } from "@/shared/ui/delayed"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog"
import { Loader2, Settings2 } from "@/shared/ui/icons"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { PageBody } from "@/shared/ui/page-body"
import { RoomAvatar } from "@/shared/ui/room-avatar"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import type { Tag } from "@/shared/ui/tag"
import { PixelLoader } from "@/shared/ui/working-status"

import { LiveTurn } from "./live-turn"
import { ROOM_BEHAVIOUR, RoomForm } from "./room-form"

/**
 * A room: the shared chat between the user and its bots. `editing` (the route's `?edit`) opens
 * the Edit room dialog, so the sidebar's "Edit room…" can land on it.
 */
export function RoomPage({
  userId,
  roomId,
  editing = false,
  onEditingChange,
}: {
  userId: string
  roomId: number
  editing?: boolean
  onEditingChange: (editing: boolean) => void
}) {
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

  const retry = () => {
    void roomList.refetch()
    void botList.refetch()
  }

  if ((roomList.isError && !roomList.data) || (botList.isError && !botList.data)) {
    return (
      <main data-route-focus className="min-h-0 flex-1 overflow-y-auto">
        <PageBody>
          <ErrorState
            message={errorMessage(roomList.error ?? botList.error, "Could not load this room.")}
            retrying={roomList.isFetching || botList.isFetching}
            onRetry={retry}
          />
        </PageBody>
      </main>
    )
  }

  if (state.rooms === null) {
    return (
      <main data-route-focus className="min-h-0 flex-1 overflow-y-auto">
        <PageBody>
          <LoadingState>Loading this room…</LoadingState>
        </PageBody>
      </main>
    )
  }

  if (!room) {
    return (
      <main data-route-focus className="min-h-0 flex-1 overflow-y-auto">
        <PageBody>
          <EmptyState
            title="This room was deleted."
            action={
              <Button variant="outline" size="sm" render={<Link to="/inbox" />}>
                Go to inbox
              </Button>
            }
          />
        </PageBody>
      </main>
    )
  }

  return (
    <RoomChat
      key={room.id}
      userId={userId}
      room={room}
      members={members}
      bots={bots}
      refreshFailed={roomList.isError || botList.isError}
      onRetryRefresh={retry}
      editing={editing}
      onEditingChange={onEditingChange}
    />
  )
}

function RoomChat({
  userId,
  room,
  members,
  bots,
  refreshFailed,
  onRetryRefresh,
  editing,
  onEditingChange,
}: {
  userId: string
  room: Room
  members: Bot[]
  bots: Bot[]
  /** The room or bot list failed to refresh; the page shows the last one loaded. */
  refreshFailed: boolean
  onRetryRefresh: () => void
  editing: boolean
  onEditingChange: (editing: boolean) => void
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
    connection,
    reconnect,
  } = useRoom(userId, room.id)
  // Members run different models; each reads what its model can and gets a note for the rest.
  const composer = useComposer({ userId, key: `room:${room.id}`, send, accept: ACCEPT })

  const returningToLatest = useRef(false)
  // The last history read, so a failed one can run again from its error line.
  const lastLoad = useRef<(() => Promise<unknown>) | null>(null)

  const { files } = composer
  const working = state?.working ?? null
  const memberNames = members.map((bot) => bot.name).join(", ") || "No bots"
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

  // Stable for ChatOutline; it remembers the jump so Try again can repeat it.
  const loadThroughAgain = useCallback(
    (messageId: number) => {
      lastLoad.current = () => loadThrough(messageId)

      return loadThrough(messageId)
    },
    [loadThrough],
  )

  function showEarlier() {
    holdScroll()
    lastLoad.current = loadEarlier
    void loadEarlier()
  }

  function showNewer() {
    release()
    lastLoad.current = loadNewer
    void loadNewer()
  }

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
    <main data-route-focus className="relative flex min-h-0 flex-1 flex-col" {...files.dropProps}>
      <input {...files.inputProps} />
      {files.dragging ? (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-brand bg-background text-md font-medium">
          Drop files to attach them
        </div>
      ) : null}
      <header
        data-app-bar
        className="flex h-(--app-header-height) shrink-0 items-center gap-3 border-b border-app-surface-divider px-4 max-md:gap-2 max-md:pl-1.5"
      >
        <SidebarTrigger className="md:hidden" />
        <RoomAvatar avatars={members.map((bot) => bot.avatar)} size={36} />
        <div className="grid min-w-0 flex-1">
          <h1 className="truncate text-md font-medium" title={room.name}>
            {room.name}
          </h1>
          <p className="truncate text-2xs text-muted-foreground" title={memberNames}>
            {memberNames}
            {working ? ` · ${working.name} is answering…` : ""}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onEditingChange(true)}>
          <Settings2 aria-hidden="true" />
          <span className="max-sm:sr-only">Edit room</span>
        </Button>
      </header>
      <FindInChat className="absolute top-[calc(var(--app-header-height)+0.5rem)] right-3 z-20" />

      {/* Float over the transcript's top edge, inside the column, so a failure never pushes
          the conversation down. */}
      {refreshFailed || trailError || historyError ? (
        <div className="pointer-events-none absolute inset-x-0 top-(--app-header-height) z-10 grid gap-1 px-4 pt-2">
          {refreshFailed ? (
            <RoomAlert
              message="Could not refresh this room. Showing the last one loaded."
              onRetry={onRetryRefresh}
            />
          ) : null}
          {trailError ? (
            <RoomAlert message={`${trailError}.`} onRetry={() => void retryTrail()} />
          ) : null}
          {historyError ? (
            <RoomAlert message={`${historyError}.`} onRetry={() => void lastLoad.current?.()} />
          ) : null}
        </div>
      ) : null}

      {state === null ? (
        <div className="mx-auto w-full max-w-(--app-chat-max-width) flex-1 px-4">
          <LoadingState>Loading messages…</LoadingState>
        </div>
      ) : messages.length === 0 && !working ? (
        <div className="grid flex-1 place-items-center p-8">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <h2 className="font-display text-xl leading-tight font-medium tracking-[-0.02em]">
              {room.name}
            </h2>
            <p className="text-sm text-muted-foreground">{ROOM_BEHAVIOUR}</p>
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
                  onClick={showEarlier}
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
                  onClick={showNewer}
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
            onLoadThrough={loadThroughAgain}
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
          {connection === "open" ? null : (
            <ConnectionStrip connection={connection} busy={working !== null} onRetry={reconnect} />
          )}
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
        onClose={() => onEditingChange(false)}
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
        <MessageBubble>
          <MessageAttachments attachments={message.attachments} />
          {message.text ? (
            <Markdown
              variant="user"
              text={message.text}
              tags={tags}
              className="[overflow-wrap:anywhere]"
            />
          ) : null}
        </MessageBubble>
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
        <p className="text-2xs font-medium text-muted-foreground">{message.name}</p>
        <Markdown text={message.text} tags={tags} />
        <MessageAttachments attachments={message.attachments} className="mt-1" />
        <HtmlViews views={message.views} className="mt-1" />
      </div>
    </div>
  )
})

/** A failed read over the room's transcript: what failed, and Try again. */
function RoomAlert({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="pointer-events-auto mx-auto flex w-full max-w-(--app-chat-max-width) flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-destructive-edge bg-destructive-tint px-3 py-1.5 text-md text-destructive"
    >
      <p className="min-w-0 flex-1">{message}</p>
      <Button variant="outline" size="xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

function Typing({ name, bot }: { name: string; bot: Bot | null }) {
  return (
    <output className="flex items-center gap-3" aria-live="polite">
      {bot ? <BotAvatar avatar={bot.avatar} size={28} /> : null}
      <span className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <PixelLoader />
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
  // The same mutation and landing place as the sidebar's Delete room.
  const deleteRoom = useActionMutation({
    mutationFn: actions.deleteRoom,
    onSuccess: async () => {
      onClose()
      await navigate({ to: "/inbox" })
    },
    loadingMessage: "Deleting room…",
    successMessage: "Room deleted",
    errorMessage: "Could not delete room",
  })

  async function onDelete() {
    const remove = await alert.confirm({
      title: `Delete ${room.name}?`,
      description: "Its messages go too; the bots keep their own chats.",
      destructive: true,
      confirmLabel: "Delete room",
    })

    if (!remove) return

    deleteRoom.mutate(room.id)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[min(40rem,calc(100dvh-6rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 flex-row items-center gap-3 border-b border-border-light p-5 pb-4">
          <RoomAvatar avatars={members.map((bot) => bot.avatar)} size={40} />
          <div className="grid min-w-0 gap-0.5">
            <DialogTitle>Edit room</DialogTitle>
          </div>
        </DialogHeader>
        <RoomForm
          key={`${room.id}:${String(open)}`}
          bots={bots}
          initial={{ name: room.name, botIds: room.botIds }}
          submitLabel="Save"
          onCancel={onClose}
          onSubmit={async (input) => {
            await actions.updateRoom({ roomId: room.id, ...input })
            onClose()
          }}
          aside={
            <Button
              variant="destructive-outline"
              type="button"
              disabled={deleteRoom.isPending}
              onClick={() => void onDelete()}
            >
              Delete room…
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
