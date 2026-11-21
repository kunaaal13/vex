import type { ApprovalCard } from "@vex/core/chat/cards"
import type { EngineSwitchView } from "@vex/core/chat/engine-fallback"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { PlanView } from "@vex/core/chat/plans"
import type { ThreadSummary } from "@vex/core/chat/schema"
import type { ChatNote } from "@vex/core/chat/side-chats"
import type { ToolCallView } from "@vex/core/chat/tool-calls"
import type { TurnTime } from "@vex/core/chat/turn-times"
import type { AnswerInput } from "@vex/core/rules/schema"
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef } from "react"

import { ThinkingBubble, type ToolDetailLoader } from "@/entities/timeline"
import { useBotThread } from "@/shared/api/bot-thread"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useMessageDraft } from "@/shared/hooks/use-message-draft"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { useTimeout } from "@/shared/hooks/use-timeout"
import { prefersReducedMotion } from "@/shared/lib/motion"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { IconButton } from "@/shared/ui/icon-button"
import { BringBack, SideChat, X } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

/** How long the panel's exit runs (`--motion-exit`), before the page unmounts it. */
const EXIT_MS = 100

/** What a side chat's timeline draws: its own part of the chat, after the fork. */
export interface SideTimelineView {
  threadId: number
  busy: boolean
  messages: readonly ChatMessage[]
  toolCalls: readonly ToolCallView[]
  turnTimes: readonly TurnTime[]
  plans: readonly PlanView[]
  cards: readonly ApprovalCard[]
  notes: readonly ChatNote[]
  switches: readonly EngineSwitchView[]
  scroller: RefObject<HTMLElement | null>
  followingEnd: RefObject<boolean>
  toolDetail: ToolDetailLoader
  answer: (input: AnswerInput) => Promise<void>
  stop: (turnId: number) => Promise<void>
  /** Sends text as the user's message in the side chat (a quick reply, a `show` button). */
  onSend: (text: string) => void
}

/** Draws a side chat's timeline; the chat page passes its own, so both chats look the same. */
export type SideTimeline = (view: SideTimelineView) => ReactNode

/** The side chat's own items: everything after the copied context (`forkedSeq`). */
function afterFork<T extends { firstSeq: number }>(items: readonly T[], forkedSeq: number): T[] {
  return items.filter((item) => item.firstSeq > forkedSeq)
}

/** The docked panel's frame: the Changes drawer's surface, beside the chat instead of over it. */
function SidePanelFrame({
  title,
  actions,
  onClose,
  children,
}: {
  title: string
  actions?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const root = useRef<HTMLElement>(null)

  // Opening the panel puts the caret in its composer, so the side question can be typed at once.
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[contenteditable='true']")?.focus()
  }, [])

  return (
    <aside
      ref={root}
      aria-label="Side chat"
      className="my-3 mr-3 flex w-[min(28rem,42vw)] shrink-0 animate-in flex-col overflow-hidden rounded-xl border border-border-light bg-app-content shadow-dialog duration-(--motion-dialog) fade-in slide-in-from-right-4"
    >
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border-light pr-2 pl-4">
        <SideChat className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
        {actions}
        <IconButton
          label="Close side chat"
          side="bottom"
          className="text-muted-foreground hover:text-foreground"
          onClick={onClose}
        >
          <X />
        </IconButton>
      </header>
      {children}
    </aside>
  )
}

/** The side chat's composer row: its draft (`useMessageDraft`), sent by `onSubmit`. */
function SideComposer({
  draft,
  onSubmit,
  label,
  placeholder,
  busy,
  onStop,
}: {
  draft: ReturnType<typeof useMessageDraft>
  onSubmit: () => void
  label: string
  placeholder: string
  busy: boolean
  onStop?: (() => void) | undefined
}) {
  return (
    <div className="grid shrink-0 gap-1.5 p-3 pt-0">
      {draft.error ? (
        <p className="text-xs text-destructive" role="alert">
          {draft.error}
        </p>
      ) : null}
      <Composer
        value={draft.draft}
        onChange={draft.setDraft}
        onSubmit={onSubmit}
        label={label}
        placeholder={placeholder}
        canSend={draft.draft.trim().length > 0 && !draft.pending}
        sendLabel={busy ? "Queue" : "Send"}
        onStop={onStop}
      />
    </div>
  )
}

/** A side chat not opened yet: the first question forks the chat and asks it there. */
function NewSideChat({
  userId,
  botId,
  parent,
  openSide,
  onOpened,
  onClose,
}: {
  userId: string
  botId: number
  parent: ThreadSummary
  openSide: (text: string, requestId: string) => Promise<ThreadSummary>
  onOpened: (side: ThreadSummary) => void
  onClose: () => void
}) {
  const created = useRef<ThreadSummary | null>(null)

  const draft = useMessageDraft(
    userId,
    `bot:${botId}:side-of:${parent.id}`,
    async (text, _files, clientId) => {
      created.current = await openSide(text, clientId)
    },
  )

  // The draft clears before the panel switches to the new side chat, so it does not linger.
  const submit = async () => {
    const sent = await draft.submit([])

    if (sent && created.current) onOpened(created.current)
  }

  return (
    <SidePanelFrame title="Side chat" onClose={onClose}>
      <div className="grid flex-1 place-content-center gap-2 p-8 text-center">
        <SideChat className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-md font-medium">Ask something on the side</p>
        <p className="text-sm text-pretty text-muted-foreground">
          The side chat knows this chat so far. This chat keeps going; bring back what you learn
          when you are done.
        </p>
      </div>
      <SideComposer
        draft={draft}
        onSubmit={() => void submit()}
        label="Side question"
        placeholder="Ask a side question…"
        busy={false}
      />
    </SidePanelFrame>
  )
}

/** An open side chat, live: its own timeline and composer, and Bring back. */
function OpenSideChat({
  userId,
  botId,
  side,
  forkedSeq,
  parentTitle,
  bringBack,
  timeline,
  onClose,
}: {
  userId: string
  botId: number
  side: ThreadSummary
  forkedSeq: number
  parentTitle: string
  bringBack: (threadId: number) => Promise<void>
  timeline: SideTimeline
  onClose: () => void
}) {
  const thread = useBotThread(botId, side.id)
  const { send, busy, messages, cards } = thread

  const draft = useMessageDraft(userId, `bot:${botId}:${side.id}`, (text, _files, clientId) =>
    send(text, [], clientId),
  )

  const view = useMemo(
    () => ({
      messages: afterFork(thread.messages, forkedSeq),
      toolCalls: afterFork(thread.toolCalls, forkedSeq),
      plans: afterFork(thread.plans, forkedSeq),
      turnTimes: thread.turnTimes.filter((time) => time.lastSeq > forkedSeq),
      cards: thread.cards.filter((card) => card.openedSeq > forkedSeq),
      notes: thread.notes.filter((note) => note.seq > forkedSeq),
      switches: thread.switches.filter((change) => change.seq > forkedSeq),
    }),
    [
      thread.messages,
      thread.toolCalls,
      thread.plans,
      thread.turnTimes,
      thread.cards,
      thread.notes,
      thread.switches,
      forkedSeq,
    ],
  )

  const { scroller, content, pinned: followingEnd } = useStickToBottom(view.messages.length > 0)

  const sendText = useActionMutation({
    mutationFn: async (text: string) => send(text),
    errorMessage: "Could not send that message",
  })

  const sendMutate = sendText.mutate
  const sendHere = useCallback((text: string) => sendMutate(text), [sendMutate])

  const bringBackNow = useActionMutation({
    mutationFn: () => bringBack(side.id),
    onSuccess: onClose,
    loadingMessage: "Bringing back what the side chat found…",
    successMessage: `Added a note to “${parentTitle}”`,
    errorMessage: "Could not bring this side chat back",
  })

  const thinking =
    busy && messages.at(-1)?.status !== "streaming" && !cards.some((card) => card.state === "open")

  return (
    <SidePanelFrame
      title={side.title ?? "Side chat"}
      onClose={onClose}
      actions={
        <IconTooltip
          label="Bring back"
          description={`Fold a short note of what you found into “${parentTitle}”`}
          side="bottom"
        >
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-muted-foreground hover:text-foreground"
            disabled={busy || bringBackNow.isPending || view.messages.length === 0}
            onClick={() => bringBackNow.mutate()}
          >
            <BringBack aria-hidden="true" />
            Bring back
          </Button>
        </IconTooltip>
      }
    >
      <section
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto [&:has([data-transcript-windowed])]:[overflow-anchor:none]"
        aria-label="Side conversation"
      >
        <div ref={content} className="grid grid-cols-1 gap-5 px-4 py-5">
          <p className="text-center text-2xs text-muted-foreground">
            Knows “{parentTitle}” up to here
          </p>
          {timeline({
            threadId: side.id,
            busy,
            ...view,
            scroller,
            followingEnd,
            toolDetail: thread.toolDetail,
            answer: thread.answer,
            stop: thread.stop,
            onSend: sendHere,
          })}
          {thinking ? <ThinkingBubble reasoning={thread.reasoning} status={false} /> : null}
        </div>
      </section>
      {thread.error ? (
        <p className="px-4 pb-2 text-xs text-destructive" role="alert">
          {thread.error}
        </p>
      ) : null}
      <SideComposer
        draft={draft}
        onSubmit={() => void draft.submit([])}
        label="Message the side chat"
        placeholder={busy ? "Queue a side message…" : "Ask a follow-up…"}
        busy={busy}
        onStop={busy ? () => void thread.stop() : undefined}
      />
    </SidePanelFrame>
  )
}

/**
 * A side chat docked beside the chat it came from (`/btw`): a fork with that chat's context, its
 * own timeline and composer. The chat itself never waits on it. Bring back folds a short note of
 * what it found into that chat. `side` null: a new one, opened by its first question.
 */
export function SideChatPanel({
  userId,
  botId,
  parent,
  side,
  openSide,
  bringBack,
  onOpened,
  onClose,
  closing,
  onExited,
  timeline,
}: {
  userId: string
  botId: number
  parent: ThreadSummary
  side: ThreadSummary | null
  openSide: (text: string, requestId: string) => Promise<ThreadSummary>
  bringBack: (threadId: number) => Promise<void>
  onOpened: (side: ThreadSummary) => void
  /** Asks the page to close the panel; it plays its exit, then calls `onExited`. */
  onClose: () => void
  /** The panel is on its way out. */
  closing: boolean
  /** The exit finished: the page unmounts the panel. */
  onExited: () => void
  timeline: SideTimeline
}) {
  useTimeout(onExited, closing ? (prefersReducedMotion() ? 0 : EXIT_MS) : null)

  return (
    <div
      data-closing={closing ? "" : undefined}
      inert={closing}
      className="flex shrink-0 transition-[opacity,translate] duration-(--motion-exit) data-closing:translate-x-4 data-closing:opacity-0"
    >
      {side ? (
        <OpenSideChat
          key={side.id}
          userId={userId}
          botId={botId}
          side={side}
          forkedSeq={side.side?.forkedSeq ?? 0}
          parentTitle={parent.title ?? "New chat"}
          bringBack={bringBack}
          timeline={timeline}
          onClose={onClose}
        />
      ) : (
        <NewSideChat
          userId={userId}
          botId={botId}
          parent={parent}
          openSide={openSide}
          onOpened={onOpened}
          onClose={onClose}
        />
      )}
    </div>
  )
}
