import { attachmentSupport } from "@kriyabot/attachments/support"
import type { ChatMessage } from "@kriyabot/chat/messages"
import type { ToolCallView } from "@kriyabot/chat/tool-calls"
import { withoutCliNotices } from "@kriyabot/engines/acp-events"
import { engineById } from "@kriyabot/engines/catalog"
import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine } from "@kriyabot/protocol/runner"
import { isQuietReply } from "@kriyabot/routines/watch"
import { toolLabel } from "@kriyabot/tools/mcp-catalog"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { ArrowUpRight, MessageSquareText, Settings2 } from "lucide-react"
import {
  type FormEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react"

import { HtmlViews, MessageAttachments, PendingFiles, useAttachments } from "@/features/attachments"
import { useBotThread } from "@/shared/api/bot-thread"
import { type BotThreads, useBotThreads } from "@/shared/api/bot-threads"
import { useHub } from "@/shared/api/hub"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import type { SessionUser } from "@/shared/auth/session.functions"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import { useOnChange } from "@/shared/hooks/use-on-change"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { readDraft, saveDraft } from "@/shared/lib/drafts"
import { PICKER_ENGINES } from "@/shared/lib/picker-engines"
import { Badge } from "@/shared/ui/badge"
import { type BotActivity, BotAvatar } from "@/shared/ui/bot-avatar"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { Delayed } from "@/shared/ui/delayed"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { type ModelChoice, ModelPicker } from "@/shared/ui/model-picker"
import { TagsContext, tagMap } from "@/shared/ui/tag"
import {
  ApprovalCardView,
  PlanCard,
  ThinkingBubble,
  ToolChip,
  type ToolDetailLoader,
  ToolRun,
  TurnTimer,
} from "@/shared/ui/timeline-items"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

import { AgentScreen, isBrowserCall } from "./agent-screen"
import { ContextRing } from "./context-ring"
import { QueuePanel } from "./queue-panel"
import { QuoteSelection } from "./quote-selection"
import { ChatSwitcher, NewChatButton } from "./thread-list"
import { UsageLimitStrip } from "./usage-limit-strip"

/** What the bot's face shows, read off the newest message. */
function activityOf(last: ChatMessage | undefined): BotActivity {
  if (last?.role === "user") return "thinking"

  if (last?.status === "streaming") return "speaking"

  return "idle"
}

/** "Codex (your ChatGPT plan…)" → "Codex": the header has room for the name only. */
const engineName = (engineId: string) => engineById(engineId)?.label.split(" (")[0] ?? engineId

/** `gpt-6.1-sol[low]` → name and effort; gateway ids drop their path; `default` reads as Default. */
function splitModel(model: string): { name: string; effort: string | null } {
  const match = /^(.*)\[([a-z-]+)\]$/.exec(model)
  const bare = match?.[1] ?? model
  const name = bare.split("/").at(-1) ?? bare

  return { name: name === "default" ? "Default" : name, effort: match?.[2] ?? null }
}

/** The bot's engine and model in the header: its logo, the model, the effort. Opens engine settings. */
function ModelChip({ botId, engineId, model }: { botId: number; engineId: string; model: string }) {
  const { name, effort } = splitModel(model)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/bots/$botId/settings/engine"
            params={{ botId }}
            className="mr-1 hidden h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-foreground/2 pr-1 pl-2 text-xs transition-colors hover:border-foreground/20 hover:bg-secondary md:inline-flex"
          />
        }
      >
        <EngineLogo engine={engineId} className="size-3.5" />
        <span className="max-w-48 truncate font-medium">{name}</span>
        {effort ? (
          <span className="rounded-full bg-secondary px-1.5 py-0.5 text-3xs text-muted-foreground">
            {effort}
          </span>
        ) : (
          <span className="w-0.5" />
        )}
      </TooltipTrigger>
      <TooltipContent>
        {engineName(engineId)} · {model}. Change it in engine settings.
      </TooltipContent>
    </Tooltip>
  )
}

/** The composer's model pill: picking saves the bot's engine and model straight away. */
function BotModelPicker({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const loadModels = useCallback((id: string) => actions.listModels(id), [actions])

  function onChange(choice: ModelChoice) {
    const onRunner = RunnerEngine.safeParse(choice.engineId).success

    void actions.updateBot({
      botId: bot.id,
      engineId: choice.engineId,
      model: choice.model,
      runnerId: onRunner ? bot.runnerId : null,
    })
  }

  return (
    <ModelPicker
      compact
      engines={PICKER_ENGINES}
      engineId={bot.engineId}
      model={bot.model}
      onChange={onChange}
      loadModels={loadModels}
    />
  )
}

/** Longer user messages (a routine's page excerpt, a pasted log) start folded. */
const FOLD_CHARS = 600

/**
 * Settled bubbles off screen skip layout and paint; the browser remembers each one's last size, so
 * the scrollbar and scroll position stay steady. Text in them is still selectable and findable.
 */
const SETTLED = "[contain-intrinsic-size:auto_6rem] [content-visibility:auto]"

/** Memoized: a streaming reply re-renders the chat per delta, and only its own row changed. */
const UserMessage = memo(function UserMessage({ message }: { message: ChatMessage }) {
  const long = message.text.length > FOLD_CHARS
  const [open, setOpen] = useState(false)

  return (
    <div className={cn("flex justify-end", SETTLED)}>
      <div className="grid max-w-[80%] min-w-0 gap-1 rounded-(--radius-user-message) bg-user-message px-3.5 py-2.5 text-md squircle">
        <MessageAttachments attachments={message.attachments} />
        {message.text ? (
          <Markdown
            variant="user"
            text={message.text}
            className={cn("[overflow-wrap:anywhere]", long && !open && "line-clamp-6")}
          />
        ) : null}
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
})

/** Memoized like `UserMessage`; only the streaming reply re-renders per delta. */
const BotMessage = memo(function BotMessage({ message, bot }: { message: ChatMessage; bot: Bot }) {
  // A check-in that found nothing worth saying: a quiet line, not a reply.
  if (message.status === "done" && isQuietReply(message.text)) {
    return (
      <p className="ml-10 text-xs text-muted-foreground italic">Checked in: nothing to report.</p>
    )
  }

  return (
    <div className={cn("flex gap-3", message.status !== "streaming" && SETTLED)}>
      <BotAvatar avatar={bot.avatar} size={28} />
      <div className="min-w-0 flex-1 pt-1">
        <Markdown
          text={withoutCliNotices(message.text)}
          streaming={message.status === "streaming"}
        />
        {message.status === "error" ? (
          <Badge variant="destructive" className="mt-2">
            Reply failed
          </Badge>
        ) : null}
      </div>
    </div>
  )
})

interface TimelineEntry {
  seq: number
  node: ReactNode
  /** Set on tool calls, so neighbouring finished ones can fold into one line. */
  call?: ToolCallView
}

/** Folds runs of two or more neighbouring finished tool calls into one expandable line. */
function groupToolRuns(
  entries: readonly TimelineEntry[],
  loadDetail: ToolDetailLoader,
): TimelineEntry[] {
  const out: TimelineEntry[] = []
  let run: ToolCallView[] = []
  let runSeq = 0

  const flush = () => {
    const [only] = run

    if (run.length > 1) {
      out.push({
        seq: runSeq,
        node: <ToolRun key={`r${runSeq}`} calls={run} loadDetail={loadDetail} />,
      })
    } else if (only) {
      out.push({
        seq: runSeq,
        node: <ToolChip key={`t${only.callId}`} call={only} loadDetail={loadDetail} />,
      })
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
  messages: readonly ChatMessage[]
  toolCalls: readonly ToolCallView[]
}): string {
  if (waiting) return "waiting for you"

  const running = toolCalls.findLast((call) => call.status === "running")

  if (running) return `using ${toolLabel(running.name)}…`

  return messages.at(-1)?.status === "streaming" ? "writing…" : "thinking…"
}

/** A new chat: the bot, what it is for, and its starter prompts to fill the composer with. */
/** What Karta's empty chat says about it (its role is instructions, not an introduction). */
const KARTA_INTRO =
  "I set up Kriya for you: new bots, routines, skills, rooms and connections. Tell me what you need."

function EmptyState({ bot, onPrompt }: { bot: Bot; onPrompt: (text: string) => void }) {
  const intro =
    bot.kind === "karta"
      ? KARTA_INTRO
      : bot.role || "No role yet. Give it one in the bot's settings."

  return (
    <div className="grid flex-1 place-items-center p-8">
      <div className="grid w-full max-w-lg justify-items-center gap-3 text-center">
        <BotAvatar avatar={bot.avatar} size={80} />
        <h2 className="font-display text-xl leading-tight font-semibold tracking-[-0.02em]">
          {bot.name}
        </h2>
        <p className="line-clamp-3 text-md text-pretty whitespace-pre-line text-muted-foreground">
          {intro}
        </p>
        {bot.starterPrompts.length > 0 ? (
          <div className="mt-3 grid w-full gap-2">
            {bot.starterPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onPrompt(prompt)}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-foreground/2 px-4 py-3 text-left text-md transition-colors hover:border-foreground/20 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <MessageSquareText
                  className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">{prompt}</span>
                <ArrowUpRight
                  className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Send a message to start.</p>
        )}
      </div>
    </div>
  )
}

/** A bot's page: its chats on the left, the open chat on the right. */
export function ChatPage({
  user,
  botId,
  threadId,
  ask,
}: {
  user: SessionUser
  botId: number
  threadId: number | undefined
  /** Text for the composer, from an "Ask Karta" link. */
  ask?: string | undefined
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
      {current ? (
        <Conversation
          key={current.id}
          user={user}
          bot={bot}
          thread={current}
          chats={chats}
          ask={ask}
        />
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
  ask,
}: {
  user: SessionUser
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  ask?: string | undefined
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
    hasEarlier,
    loadingEarlier,
    loadEarlier,
    toolDetail,
  } = useBotThread(user.id, botId, thread.id)
  const facts = useModelFacts(bot.engineId, bot.model)
  const support = attachmentSupport(bot.engineId, bot.model, facts)
  const files = useAttachments({ accept: support.accept })
  const tags = useTags({ bot })
  const knownTags = useMemo(() => tagMap(tags), [tags])
  const draftKey = `bot:${botId}:${thread.id}`
  const [draft, setDraftText] = useState(() => ask || readDraft(draftKey))
  const setDraft = (text: string) => {
    setDraftText(text)
    saveDraft(draftKey, text)
  }
  const navigate = useNavigate()

  // A new `?ask=` while this chat is already open (⌘K from this page) replaces the draft too.
  useOnChange(ask, (next) => {
    if (next) setDraft(next)
  })

  // `?ask=` filled the composer once; drop it from the URL so a reload does not fill it again.
  useEffect(() => {
    if (ask === undefined) return

    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { thread: thread.id },
      replace: true,
    })
  }, [ask, botId, thread.id, navigate])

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
      node: <ToolChip key={`t${call.callId}`} call={call} loadDetail={toolDetail} />,
    })),
    // Files a bot shared sit right under the call that made them.
    ...toolCalls
      .filter((call) => call.files.length > 0)
      .map((call) => ({
        seq: call.firstSeq + 0.1,
        node: (
          <MessageAttachments key={`f${call.callId}`} attachments={call.files} className="ml-10" />
        ),
      })),
    // Pages a bot published show, sandboxed, right under the call too.
    ...toolCalls
      .filter((call) => call.view !== null)
      .map((call) => ({
        seq: call.firstSeq + 0.2,
        node: (
          <HtmlViews
            key={`g${call.callId}`}
            views={call.view ? [call.view] : []}
            className="ml-10"
          />
        ),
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
  const shown = groupToolRuns(timeline, toolDetail)
  const holdScroll = useKeepScrollOnPrepend(scroller, shown[0]?.seq)

  function showEarlier() {
    holdScroll()
    void loadEarlier()
  }

  async function submit() {
    const text = draft.trim()
    const refs = files.refs

    // While a reply runs, the message queues and sends when the thread is free.
    if (!text && refs.length === 0) return

    if (files.uploading) return

    setDraft("")
    files.clear()

    await send(text, refs)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    void submit()
  }

  return (
    // Tags (skills, servers) in every message of this chat show as pills.
    <TagsContext value={knownTags}>
      <main className="relative flex min-h-0 flex-1 flex-col" {...files.dropProps}>
        <input {...files.inputProps} />
        {files.dragging ? (
          <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-brand/60 bg-background/80 text-md font-medium backdrop-blur-sm">
            Drop files to attach them
          </div>
        ) : null}
        <header className="flex h-(--app-header-height) shrink-0 items-center gap-1 px-3">
          <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-1">
            <Link
              to="/bots/$botId/settings"
              params={{ botId }}
              className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-secondary"
              title={`${bot.name}'s settings`}
            >
              <BotAvatar
                avatar={bot.avatar}
                size={24}
                activity={waiting ? "idle" : activityOf(messages.at(-1))}
              />
              <h1 className="text-md font-semibold">{bot.name}</h1>
            </Link>
            <span aria-hidden="true" className="text-muted-foreground/40">
              /
            </span>
            <ChatSwitcher bot={bot} chats={chats} current={thread} />
            {busy ? (
              <output
                key={activity}
                className="flex min-w-0 animate-in items-center gap-1.5 truncate pl-1 text-2xs text-muted-foreground fade-in"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-info"
                />
                <span className="truncate">{activity}</span>
              </output>
            ) : null}
          </nav>
          <ModelChip botId={botId} engineId={bot.engineId} model={bot.model} />
          <NewChatButton bot={bot} chats={chats} />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  render={
                    <Link to="/bots/$botId/settings" params={{ botId }} aria-label="Bot settings" />
                  }
                />
              }
            >
              <Settings2 aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Bot settings</TooltipContent>
          </Tooltip>
        </header>

        {messages.length === 0 ? (
          <EmptyState bot={bot} onPrompt={setDraft} />
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <section
              ref={scroller}
              className="relative flex-1 overflow-y-auto mask-[linear-gradient(to_bottom,transparent,black_1.5rem)]"
              aria-label="Conversation"
            >
              <div
                ref={content}
                className="mx-auto grid w-full max-w-(--app-chat-max-width) gap-5 px-4 py-6"
              >
                {hasEarlier ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-self-center text-muted-foreground"
                    disabled={loadingEarlier}
                    onClick={showEarlier}
                  >
                    {loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}
                  </Button>
                ) : null}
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
          <form
            className="mx-auto grid w-full max-w-(--app-chat-max-width) gap-1.5"
            onSubmit={onSubmit}
          >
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
              <Composer
                value={draft}
                onChange={setDraft}
                onSubmit={() => void submit()}
                label={`Message ${bot.name}`}
                placeholder={busy ? `Queue a message for ${bot.name}…` : `Message ${bot.name}…`}
                canSend={(draft.trim().length > 0 || files.refs.length > 0) && !files.uploading}
                attach={{
                  onClick: files.openPicker,
                  disabled: support.reason !== null,
                  tooltip: support.reason ?? support.hint ?? "Attach files",
                }}
                onPaste={files.onPaste}
                tags={tags}
                above={
                  files.items.length > 0 || files.error ? <PendingFiles files={files} /> : null
                }
                sendLabel={busy ? "Queue" : "Send"}
                onStop={busy ? () => void stop() : undefined}
                className={cn((queue.items.length > 0 || limit !== null) && "rounded-t-none")}
              >
                <BotModelPicker bot={bot} />
                <ContextRing context={context} windowSize={facts?.context ?? null} />
              </Composer>
            </div>
          </form>
        </div>
      </main>
    </TagsContext>
  )
}
