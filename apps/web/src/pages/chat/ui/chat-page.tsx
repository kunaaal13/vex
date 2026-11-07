import type { ChatMessage } from "@kriyabot/chat/messages"
import type { ToolCallView } from "@kriyabot/chat/tool-calls"
import { engineById } from "@kriyabot/engines/catalog"
import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { isQuietReply } from "@kriyabot/routines/watch"
import { toolLabel } from "@kriyabot/tools/mcp-catalog"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { ArrowUp, Settings2, Square } from "lucide-react"
import { type FormEvent, type ReactNode, type KeyboardEvent, useState } from "react"

import { useBotThread } from "@/shared/api/bot-thread"
import { type BotThreads, useBotThreads } from "@/shared/api/bot-threads"
import { useHub } from "@/shared/api/hub"
import type { SessionUser } from "@/shared/auth/session.functions"
import { readDraft, saveDraft } from "@/shared/lib/drafts"
import { useStickToBottom } from "@/shared/lib/use-stick-to-bottom"
import { Badge } from "@/shared/ui/badge"
import { type BotActivity, BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { Textarea } from "@/shared/ui/textarea"
import {
  ApprovalCardView,
  PlanCard,
  ThinkingBubble,
  ToolChip,
  ToolRun,
  TurnTimer,
} from "@/shared/ui/timeline-items"

import { AgentScreen, isBrowserCall } from "./agent-screen"
import { ContextRing } from "./context-ring"
import { QueuePanel } from "./queue-panel"
import { QuoteSelection } from "./quote-selection"
import { ThreadList, ThreadPicker } from "./thread-list"
import { UsageLimitStrip } from "./usage-limit-strip"

/** What the bot's face shows, read off the newest message. */
function activityOf(last: ChatMessage | undefined): BotActivity {
  if (last?.role === "user") return "thinking"

  if (last?.status === "streaming") return "speaking"

  return "idle"
}

/** "Codex (your ChatGPT plan…)" → "Codex": the header has room for the name only. */
const engineName = (engineId: string) => engineById(engineId)?.label.split(" (")[0] ?? engineId

/** Longer user messages (a routine's page excerpt, a pasted log) start folded. */
const FOLD_CHARS = 600

function UserMessage({ message }: { message: ChatMessage }) {
  const long = message.text.length > FOLD_CHARS
  const [open, setOpen] = useState(false)

  return (
    <div className="flex justify-end">
      <div className="grid max-w-[80%] min-w-0 gap-1 rounded-2xl rounded-br-md bg-muted px-4 py-2.5">
        <p
          className={cn(
            "text-sm whitespace-pre-wrap [overflow-wrap:anywhere]",
            long && !open && "line-clamp-6",
          )}
        >
          {message.text}
        </p>
        {long ? (
          <button
            type="button"
            className="justify-self-end text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setOpen(!open)}
          >
            {open ? "Show less" : "Show more"}
          </button>
        ) : null}
      </div>
    </div>
  )
}

function BotMessage({ message, bot }: { message: ChatMessage; bot: Bot }) {
  // A check-in that found nothing worth saying: a quiet line, not a reply.
  if (message.status === "done" && isQuietReply(message.text)) {
    return (
      <p className="ml-10 text-xs text-muted-foreground italic">Checked in: nothing to report.</p>
    )
  }

  return (
    <div className="flex gap-3">
      <BotAvatar avatar={bot.avatar} size={28} />
      <div className="min-w-0 flex-1 pt-1">
        <Markdown text={message.text} />
        {message.status === "streaming" ? (
          <span className="inline-block h-4 w-1.5 animate-pulse rounded-sm bg-foreground/70 align-middle" />
        ) : null}
        {message.status === "error" ? (
          <Badge variant="destructive" className="mt-2">
            Reply failed
          </Badge>
        ) : null}
      </div>
    </div>
  )
}

interface TimelineEntry {
  seq: number
  node: ReactNode
  /** Set on tool calls, so neighbouring finished ones can fold into one line. */
  call?: ToolCallView
}

/** Folds runs of two or more neighbouring finished tool calls into one expandable line. */
function groupToolRuns(entries: readonly TimelineEntry[]): TimelineEntry[] {
  const out: TimelineEntry[] = []
  let run: ToolCallView[] = []
  let runSeq = 0

  const flush = () => {
    const [only] = run

    if (run.length > 1) {
      out.push({ seq: runSeq, node: <ToolRun key={`r${runSeq}`} calls={run} /> })
    } else if (only) {
      out.push({ seq: runSeq, node: <ToolChip key={`t${only.callId}`} call={only} /> })
    }

    run = []
  }

  for (const entry of entries) {
    if (entry.call && entry.call.status !== "running") {
      if (run.length === 0) runSeq = entry.seq

      run.push(entry.call)
    } else {
      flush()
      out.push(entry)
    }
  }

  flush()

  return out
}

/** The bot's newest action, for the header: waiting, the tool it is using, writing or thinking. */
function activityLine({
  waiting,
  messages,
  toolCalls,
}: {
  waiting: boolean
  messages: ChatMessage[]
  toolCalls: ToolCallView[]
}): string {
  if (waiting) return "waiting for you"

  const running = toolCalls.findLast((call) => call.status === "running")

  if (running) return `using ${toolLabel(running.name)}…`

  return messages.at(-1)?.status === "streaming" ? "writing…" : "thinking…"
}

function EmptyState({ bot }: { bot: Bot }) {
  return (
    <div className="grid flex-1 place-items-center p-8">
      <div className="grid max-w-md justify-items-center gap-3 text-center">
        <BotAvatar avatar={bot.avatar} size={80} />
        <h2 className="text-lg font-semibold">{bot.name}</h2>
        <p className="line-clamp-4 text-sm text-muted-foreground">
          {bot.role || "No role yet. Give it one in the bot's settings."}
        </p>
        <p className="text-xs text-muted-foreground">Send a message to start.</p>
      </div>
    </div>
  )
}

/** A bot's page: its chats on the left, the open chat on the right. */
export function ChatPage({
  user,
  botId,
  threadId,
}: {
  user: SessionUser
  botId: number
  threadId: number | undefined
}) {
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === botId)
  const chats = useBotThreads(user.id, botId)
  // The asked-for chat if it still exists, else the most recent one.
  const current =
    chats.threads?.find((thread) => thread.id === threadId) ?? chats.threads?.[0] ?? null

  if (!bot) {
    return (
      <main className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground">
        {state.bots === null ? (
          <Delayed>Loading…</Delayed>
        ) : (
          <Link to="/" className="hover:text-foreground">
            This bot no longer exists. Create one
          </Link>
        )}
      </main>
    )
  }

  return (
    <div className="flex min-h-0 flex-1">
      <ThreadList bot={bot} chats={chats} currentId={current?.id ?? null} />
      {current ? (
        <Conversation key={current.id} user={user} bot={bot} thread={current} chats={chats} />
      ) : (
        <main className="grid flex-1 place-items-center text-sm text-muted-foreground">
          <Delayed>Loading chats…</Delayed>
        </main>
      )}
    </div>
  )
}

/** One chat with the bot, live. */
function Conversation({
  user,
  bot,
  thread,
  chats,
}: {
  user: SessionUser
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
}) {
  const botId = bot.id
  const {
    messages,
    cards,
    toolCalls,
    reasoning,
    error,
    send,
    answer,
    busy,
    queue,
    stop,
    steer,
    unqueue,
    resumeQueue,
    limit,
    dismissLimit,
    setLimitResume,
    plans,
    context,
    turnTimes,
  } = useBotThread(user.id, botId, thread.id)
  const draftKey = `bot:${botId}:${thread.id}`
  const [draft, setDraftText] = useState(() => readDraft(draftKey))
  const setDraft = (text: string) => {
    setDraftText(text)
    saveDraft(draftKey, text)
  }

  // Working but not writing yet, and not waiting on the user: show the thinking bubble.
  const thinking =
    busy &&
    messages.at(-1)?.status !== "streaming" &&
    !cards.some((card) => card.state === "open") &&
    !toolCalls.some((call) => call.status === "running")

  const { scroller, content, atEnd, jump } = useStickToBottom(messages.length > 0)

  const waiting = busy && cards.some((card) => card.state === "open")
  const activity = activityLine({ waiting, messages, toolCalls })

  // Keys 1–4 answer the oldest open card only, so one press never answers two.
  const firstOpenCard = cards.find((card) => card.state === "open")

  // One timeline in log order: messages, tool chips and approval cards.
  const timeline = [
    ...messages.map((message) => ({
      seq: message.firstSeq,
      node:
        message.role === "user" ? (
          <UserMessage key={`m${message.firstSeq}`} message={message} />
        ) : (
          <BotMessage key={`m${message.firstSeq}`} message={message} bot={bot} />
        ),
    })),
    ...toolCalls.map((call) => ({
      seq: call.firstSeq,
      call,
      node: <ToolChip key={`t${call.callId}`} call={call} />,
    })),
    ...turnTimes.map((time) => ({
      seq: time.lastSeq + 0.4,
      node: <TurnTimer key={`w${time.turnId}`} time={time} />,
    })),
    ...plans.map((plan) => ({
      seq: plan.firstSeq,
      node: <PlanCard key={`p${plan.turnId}`} plan={plan} />,
    })),
    ...cards.map((card) => ({
      seq: card.openedSeq,
      node: (
        <ApprovalCardView
          key={`c${card.id}`}
          card={card}
          onAnswer={(input) => void answer(input)}
          onStop={() => void stop()}
          shortcuts={card.id === firstOpenCard?.id}
        />
      ),
    })),
    {
      // Right after the latest browser call, so the screen sits where the browsing happens.
      seq: (toolCalls.findLast((call) => isBrowserCall(call.name))?.firstSeq ?? Infinity) + 0.5,
      node: (
        <AgentScreen key="screen" userId={user.id} botId={botId} threadId={thread.id} busy={busy} />
      ),
    },
  ].toSorted((a, b) => a.seq - b.seq)
  const shown = groupToolRuns(timeline)

  async function submit() {
    const text = draft.trim()

    // While a reply runs, the message queues and sends when the thread is free.
    if (!text) return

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
        <BotAvatar
          avatar={bot.avatar}
          size={36}
          activity={waiting ? "idle" : activityOf(messages.at(-1))}
        />
        <div className="grid min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">
            {bot.name}
            <span className="font-normal text-muted-foreground">
              {" "}
              · {thread.title ?? "New chat"}
            </span>
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            {engineName(bot.engineId)} · {bot.model}
            {busy ? (
              <span key={activity} className="animate-in fade-in slide-in-from-bottom-1">
                {" "}
                · {activity}
              </span>
            ) : null}
          </p>
        </div>
        <ThreadPicker bot={bot} chats={chats} currentId={thread.id} />
        <Button asChild variant="ghost" size="sm">
          <Link to="/bots/$botId/settings" params={{ botId }}>
            <Settings2 aria-hidden="true" />
            <span className="max-sm:sr-only">Edit bot</span>
          </Link>
        </Button>
      </header>

      {messages.length === 0 ? (
        <EmptyState bot={bot} />
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <section
            ref={scroller}
            className="relative flex-1 overflow-y-auto"
            aria-label="Conversation"
          >
            <div ref={content} className="mx-auto grid w-full max-w-3xl gap-4 px-4 py-6">
              {shown.map((item) => item.node)}
              {thinking ? <ThinkingBubble reasoning={reasoning} /> : null}
            </div>
          </section>
          <JumpToLatest visible={!atEnd} onJump={jump} />
          <QuoteSelection
            container={scroller}
            onQuote={(text) => {
              const quote = text
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n")

              setDraft(draft ? `${draft}\n\n${quote}\n\n` : `${quote}\n\n`)
            }}
          />
        </div>
      )}

      <div className="px-4 pb-4">
        <form className="mx-auto grid w-full max-w-3xl gap-1.5" onSubmit={onSubmit}>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            {limit ? (
              <UsageLimitStrip
                limit={limit}
                onAutoResume={(on) => void setLimitResume(on)}
                onDismiss={() => void dismissLimit()}
              />
            ) : null}
            <QueuePanel
              queue={queue}
              onSteer={(id) => void steer(id)}
              onRemove={(id) => void unqueue(id)}
              onResume={() => void resumeQueue()}
            />
            <div
              className={cn(
                "flex items-end gap-2 rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/40",
                (queue.items.length > 0 || limit !== null) && "rounded-t-none",
              )}
            >
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={busy ? `Queue a message for ${bot.name}…` : `Message ${bot.name}…`}
                aria-label={`Message ${bot.name}`}
                rows={1}
                className="max-h-48 min-h-9 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
              />
              <ContextRing context={context} />
              {busy ? (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="shrink-0 rounded-full"
                  aria-label="Stop"
                  title="Stop the reply"
                  onClick={() => void stop()}
                >
                  <Square className="fill-current" aria-hidden="true" />
                </Button>
              ) : null}
              <Button
                type="submit"
                size="icon"
                className="shrink-0 rounded-full"
                aria-label={busy ? "Queue" : "Send"}
                disabled={!draft.trim()}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            </div>
          </div>
          <p className="text-center text-[11px] text-muted-foreground">
            {busy
              ? "Enter queues it for after this reply · Stop ends the reply"
              : "Enter to send · Shift + Enter for a new line"}
          </p>
        </form>
      </div>
    </main>
  )
}
