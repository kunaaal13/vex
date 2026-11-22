import type { Bot } from "@vex/core/bots/schema"
import type { ApprovalCard } from "@vex/core/chat/cards"
import { type ChangesView } from "@vex/core/chat/changes"
import type { EngineSwitchView } from "@vex/core/chat/engine-fallback"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { PlanView } from "@vex/core/chat/plans"
import type { SkillSuggestion } from "@vex/core/chat/reply-blocks"
import { turnRanTools } from "@vex/core/chat/retry"
import { type ChatNote } from "@vex/core/chat/side-chats"
import {
  nestSubagentCards,
  nestSubagentSteps,
  reactionsBySeq,
  type ToolCallView,
} from "@vex/core/chat/tool-calls"
import { latestTurnOffers } from "@vex/core/chat/turn-offers"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { readUserError } from "@vex/core/chat/user-errors"
import { withoutCliNotices } from "@vex/core/engines/acp-events"
import { isQuietReply } from "@vex/core/routines/watch"
import type { AnswerInput } from "@vex/core/rules/schema"
import { isUndefined } from "@vex/core/shared/guards"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { NOTIFY_ME, notifyMeMessage } from "@vex/core/tools/notify-me"
import { PIN_MESSAGE } from "@vex/core/tools/pin-message"
import { REACT, SHOW, SKILL_SUGGEST, SUGGEST_REPLIES } from "@vex/core/tools/reply-tools"
import { cn } from "cn"
import { isValidElement, lazy, memo, type ReactNode, Suspense, use, useMemo, useState } from "react"

import {
  ApprovalCardView,
  NoteLine,
  PlanCard,
  QuickReplies,
  ShowBlocks,
  EngineSwitchLine,
  ProgressLine,
  SubagentRun,
  ToolChip,
  type ToolDetailLoader,
  ToolRun,
  TurnFooter,
} from "@/entities/timeline"
import { MessageAttachments } from "@/features/attachments"
import { turnAnchor } from "@/features/chat-outline"
import { TurnChanges } from "@/features/code-changes"
import { PinToggle } from "@/features/pinned-messages"
import { RoleChangeLine } from "@/features/role-change"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useLiveView } from "@/shared/api/live-view"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Pencil } from "@/shared/ui/icons"
import { Markdown } from "@/shared/ui/markdown"
import { IconTooltip } from "@/shared/ui/tooltip"

import { groupToolRuns, type TimelineEntry, turnReplyTexts } from "../model/chat-timeline"
import { AgentScreen, isBrowserCall } from "./agent-screen"
import { FailedReplyNote } from "./failed-reply"
import { ConclusionsMessage, GuestMessage } from "./second-opinion-messages"
import { RapidTranscriptScroll, TranscriptRows, type TranscriptRow } from "./transcript-rows"

/** Pages a bot published load with the first row that shows one. */
const HtmlViews = lazy(() =>
  import("@/features/attachments").then((module) => ({ default: module.HtmlViews })),
)

/** Marks a message's row with its seq, so a pin can scroll to it. */
export const MESSAGE_ATTRIBUTE = "data-message-seq"

function messageAnchor(seq: number) {
  return { [MESSAGE_ATTRIBUTE]: seq }
}

/** Longer user messages (a routine's page excerpt, a pasted log) start folded. */
const FOLD_CHARS = 600

/**
 * Settled bubbles off screen skip layout and paint; the browser remembers each one's last size, so
 * the scrollbar and scroll position stay steady. Text in them is still selectable and findable.
 */
const SETTLED = "[contain-intrinsic-size:auto_6rem] [content-visibility:auto]"

/** Memoized: a streaming reply re-renders the chat per delta, and only its own row changed. */
const UserMessage = memo(function UserMessage({
  message,
  onEdit,
  reaction,
  pinned,
  onTogglePin,
}: {
  message: ChatMessage
  /** Set on the user's latest message: edit it in a branch cut just before it. */
  onEdit?: ((message: ChatMessage) => void) | undefined
  /** The bot's emoji on this message (`react`), shown as a badge on the bubble. */
  reaction: string | undefined
  pinned: boolean
  onTogglePin: (seq: number) => void
}) {
  const [open, setOpen] = useState(false)

  const long = message.text.length > FOLD_CHARS

  return (
    <div
      {...turnAnchor(message.firstSeq)}
      {...messageAnchor(message.firstSeq)}
      className={cn("group/user group/message grid justify-items-end gap-1.5 pt-3", SETTLED)}
    >
      <div className="grid max-w-[88%] min-w-0 justify-items-end gap-1.5 sm:max-w-[80%]">
        <div
          className={cn(
            "relative grid min-w-0 gap-1.5 rounded-xl rounded-ee-md bg-background bg-[linear-gradient(var(--user-message),var(--user-message))] px-3.5 py-2.5",
            reaction && "mb-2.5",
          )}
        >
          <MessageAttachments attachments={message.attachments} />
          {message.text ? (
            <Markdown
              variant="user"
              text={message.text}
              className={cn(
                "text-md leading-relaxed [overflow-wrap:anywhere]",
                long && !open && "line-clamp-6",
              )}
            />
          ) : null}
          {long ? (
            <button
              type="button"
              className="justify-self-end rounded-sm text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:focus-ring"
              onClick={() => setOpen(!open)}
            >
              {open ? "Show less" : "Show more"}
            </button>
          ) : null}
          {reaction ? (
            <span className="absolute start-2 -bottom-3 grid h-6 min-w-6 place-items-center rounded-full border border-border-light bg-card px-1 text-sm leading-none">
              <span aria-hidden="true">{reaction}</span>
              <span className="sr-only">The bot reacted with {reaction}</span>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-0.5 text-muted-foreground pointer-coarse:gap-1">
          <span className="me-1 text-xs font-medium">You</span>
          {onEdit ? (
            <IconTooltip label="Edit and resend in a new branch">
              <Button
                variant="ghost"
                size="xs"
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
                aria-label="Edit and resend in a new branch"
                onClick={() => onEdit(message)}
              >
                <Pencil aria-hidden="true" />
                Edit
              </Button>
            </IconTooltip>
          ) : null}
          <PinToggle
            pinned={pinned}
            onToggle={() => onTogglePin(message.firstSeq)}
            className="opacity-100 pointer-coarse:size-11"
          />
        </div>
      </div>
    </div>
  )
})

/** Memoized like `UserMessage`; only the streaming reply re-renders per delta. */
const BotMessage = memo(function BotMessage({
  message,
  bot,
  ranTools,
  onRetry,
  pinned,
  onTogglePin,
}: {
  message: ChatMessage
  bot: Bot
  /** The message's turn called tools, so a failure continues rather than resends. */
  ranTools: boolean
  onRetry: (failed: ChatMessage) => void
  pinned: boolean
  onTogglePin: (seq: number) => void
}) {
  const rapid = use(RapidTranscriptScroll)

  // A check-in that found nothing worth saying: a quiet line, not a reply.
  if (message.status === "done" && isQuietReply(message.text)) {
    return (
      <p className="ml-10 text-xs text-muted-foreground italic">Checked in: nothing to report.</p>
    )
  }

  const failure = message.status === "error" ? readUserError(message.text) : null
  const text = withoutCliNotices(message.text)

  // A turn that answered with a reaction alone leaves no words: no empty bubble for it.
  if (message.status === "done" && !text.trim()) return null

  return (
    <div
      {...messageAnchor(message.firstSeq)}
      className={cn(
        "group/message flex items-start gap-3",
        message.status !== "streaming" && SETTLED,
      )}
    >
      {rapid ? (
        <span aria-hidden="true" className="size-[28px] shrink-0" />
      ) : (
        <BotAvatar avatar={bot.avatar} size={28} />
      )}
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-h-5 items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{bot.name}</span>
          {message.status === "streaming" ? null : (
            <PinToggle pinned={pinned} onToggle={() => onTogglePin(message.firstSeq)} />
          )}
        </div>
        {failure ? (
          <>
            {failure.reply ? (
              <Markdown
                text={withoutCliNotices(failure.reply)}
                className="text-md leading-relaxed"
              />
            ) : null}
            <FailedReplyNote
              failure={failure}
              ranTools={ranTools}
              onRetry={() => onRetry(message)}
            />
          </>
        ) : (
          <Markdown
            text={text}
            streaming={message.status === "streaming"}
            className="text-md leading-relaxed"
          />
        )}
      </div>
    </div>
  )
})

/** A second opinion's message (a guest's answer or the conclusions); null for anyone else's. */
function speakerRow(message: ChatMessage): ReactNode {
  const speaker = message.speaker

  if (!speaker) return null

  return (
    <div key={`m${message.firstSeq}`} {...messageAnchor(message.firstSeq)} className={SETTLED}>
      {speaker.kind === "guest" ? (
        <GuestMessage message={message} speaker={speaker} />
      ) : (
        <ConclusionsMessage message={message} guestName={speaker.name} />
      )}
    </div>
  )
}

/** Tools whose result shows elsewhere (blocks, reply buttons, the skill offer, a badge, a question card, a pin). */
const REPLY_TOOLS = new Set([
  SHOW.name,
  SUGGEST_REPLIES.name,
  SKILL_SUGGEST.name,
  REACT.name,
  ASK_USER.name,
  PIN_MESSAGE.name,
])

/** Cards a CLI subagent's steps asked, by its call id, and how the page draws one in its row. */
interface SubagentCards {
  inside: ReadonlyMap<string, readonly ApprovalCard[]>
  render: (card: ApprovalCard) => ReactNode
}

/**
 * One tool call's timeline entry: a `notify_me` update reads as a progress line and a CLI
 * subagent as one row holding its steps (from `steps`) and the cards they asked, neither of
 * which folds into a run; any other call is a chip. A reply tool that worked has no row: its
 * blocks, replies, skill offer or reaction badge are the result.
 */
function toolEntry(
  call: ToolCallView,
  steps: ReadonlyMap<string, readonly ToolCallView[]>,
  loadDetail: ToolDetailLoader,
  subagentCards: SubagentCards,
): TimelineEntry<ReactNode>[] {
  if (call.status !== "failed" && REPLY_TOOLS.has(call.name)) return []

  const progress = call.name === NOTIFY_ME.name ? notifyMeMessage(call.input) : null

  if (progress !== null) {
    return [{ seq: call.firstSeq, node: <ProgressLine key={`t${call.callId}`} text={progress} /> }]
  }

  if (call.subagent) {
    return [
      {
        seq: call.firstSeq,
        node: (
          <SubagentRun
            key={`t${call.callId}`}
            call={call}
            steps={steps}
            loadDetail={loadDetail}
            cards={subagentCards.inside}
            renderCard={subagentCards.render}
          />
        ),
      },
    ]
  }

  return [{ seq: call.firstSeq, call }]
}

/**
 * The user's latest message when it can be edited and resent: it has text and opened its turn, so
 * a branch through the turn before keeps everything earlier. A message steered into a running turn
 * shares that turn with the one before it, and a cut there would lose both.
 */
function editableMessage(messages: readonly ChatMessage[]): ChatMessage | undefined {
  const last = messages.findLast((message) => message.role === "user")

  // A second opinion's message is not the user's to edit.
  if (!last?.text.trim() || last.speaker) return undefined

  const opener = messages.find((message) => message.turnId === last.turnId)

  return opener === last ? last : undefined
}

type CardViewProps = Parameters<typeof ApprovalCardView>[0]

/** What the timeline needs to draw everything a streamed delta leaves alone. */
interface SettledRowsInput {
  bot: Bot
  threadId: number
  busy: boolean
  /** The transcript without the reply still streaming. */
  settled: readonly ChatMessage[]
  toolCalls: readonly ToolCallView[]
  /** Turn times whose footer is final: the running turn's footer ticks with each delta. */
  finishedTimes: readonly TurnTime[]
  plans: readonly PlanView[]
  cards: readonly ApprovalCard[]
  notes: readonly ChatNote[]
  switches: readonly EngineSwitchView[]
  changes: readonly ChangesView[]
  pinned: ReadonlySet<number>
  toolDetail: ToolDetailLoader
  answer: (input: AnswerInput) => Promise<void>
  stop: () => Promise<void>
  onSend: (text: string) => void
  onSaveSkill: (skill: SkillSuggestion) => void
  onRetry: (failed: ChatMessage) => void
  onBranch?: ((turnId: number) => void) | undefined
  onEdit?: ((message: ChatMessage) => void) | undefined
  onOpenChanges: (seq: number, path: string | null) => void
  onTogglePin: (seq: number) => void
  /** Opens a Live View link for a handoff card. */
  openBrowser: CardViewProps["openBrowser"]
  /** Stores a secret a card asked for. */
  provideSecret: CardViewProps["provideSecret"]
}

/**
 * Every row the transcript draws except the reply still streaming and its running footer. A text
 * delta changes none of its inputs, so this list survives the whole reply instead of being rebuilt
 * 40 times a second.
 */
function settledRows(input: SettledRowsInput): TranscriptRow[] {
  const { bot, threadId, busy, settled, toolCalls } = input
  const { finishedTimes, plans, cards, notes, switches } = input
  const { changes, pinned, toolDetail, answer, stop, onSend, onSaveSkill, onRetry } = input
  const { onBranch, onEdit, onOpenChanges, onTogglePin, openBrowser, provideSecret } = input

  const replyTexts = turnReplyTexts(settled)

  // Quick replies and "Save as skill" belong to the newest finished turn only.
  const offers = busy ? null : latestTurnOffers(finishedTimes, toolCalls)

  // Keys 1–4 answer the oldest open card only, so one press never answers two.
  const firstOpenCard = cards.find((card) => card.state === "open")

  const editable = busy ? undefined : editableMessage(settled)
  const nested = nestSubagentSteps(toolCalls)
  // A card a subagent's step asked sits in that subagent's row, under the step.
  const nestedCards = nestSubagentCards(cards, toolCalls)

  const cardView = (card: ApprovalCard, inRow: boolean) => (
    <ApprovalCardView
      key={`c${card.id}`}
      card={card}
      onAnswer={(value) => void answer(value)}
      onStop={() => void stop()}
      shortcuts={card.id === firstOpenCard?.id}
      openBrowser={openBrowser}
      provideSecret={provideSecret}
      nested={inRow}
    />
  )

  const subagentCards: SubagentCards = {
    inside: nestedCards.inside,
    render: (card) => cardView(card, true),
  }
  const reactions = reactionsBySeq(toolCalls)
  const turnEndSeqs = new Map<number, number>()

  if (changes.length > 0) {
    for (const time of finishedTimes) turnEndSeqs.set(time.turnId, time.lastSeq)
  }

  // A closed second opinion's conclusions end their turn at once: no footer under them.
  const noteTurns = new Set(
    settled.flatMap((message) => (message.speaker?.kind === "conclusions" ? [message.turnId] : [])),
  )

  const entries: TimelineEntry<ReactNode>[] = [
    ...settled.map((message) => ({
      seq: message.firstSeq,
      node:
        speakerRow(message) ??
        (message.role === "user" ? (
          <UserMessage
            key={`m${message.firstSeq}`}
            message={message}
            onEdit={message === editable ? onEdit : undefined}
            reaction={reactions.get(message.firstSeq)}
            pinned={pinned.has(message.firstSeq)}
            onTogglePin={onTogglePin}
          />
        ) : (
          <BotMessage
            key={`m${message.firstSeq}`}
            message={message}
            bot={bot}
            ranTools={message.status === "error" && turnRanTools(message.turnId, toolCalls)}
            onRetry={onRetry}
            pinned={pinned.has(message.firstSeq)}
            onTogglePin={onTogglePin}
          />
        )),
    })),
    // A CLI subagent's calls sit inside its row.
    ...nested.top.flatMap((call) => toolEntry(call, nested.steps, toolDetail, subagentCards)),
    // Files a bot shared sit right under the call that made them.
    ...toolCalls.flatMap((call) =>
      call.files.length > 0
        ? [
            {
              seq: call.firstSeq + 0.1,
              node: (
                <MessageAttachments
                  key={`f${call.callId}`}
                  attachments={call.files}
                  className="ml-10"
                />
              ),
            },
          ]
        : [],
    ),
    // Pages a bot published show, sandboxed, right under the call too.
    ...toolCalls.flatMap((call) =>
      call.view
        ? [
            {
              seq: call.firstSeq + 0.2,
              node: (
                <Suspense fallback={null}>
                  <HtmlViews key={`g${call.callId}`} views={[call.view]} className="ml-10" />
                </Suspense>
              ),
            },
          ]
        : [],
    ),
    // Blocks a bot drew with `show` sit under the call as well.
    ...toolCalls.flatMap((call) =>
      call.blocks
        ? [
            {
              seq: call.firstSeq + 0.3,
              node: (
                <ShowBlocks
                  key={`b${call.callId}`}
                  blocks={call.blocks}
                  onSend={onSend}
                  className="ml-10"
                />
              ),
            },
          ]
        : [],
    ),
    // A bot's instructions a call rewrote, with View and Undo, under that call.
    ...toolCalls.flatMap((call) =>
      call.roleChange && call.status === "ok"
        ? [
            {
              seq: call.firstSeq + 0.25,
              node: (
                <RoleChangeLine
                  key={`i${call.callId}`}
                  change={call.roleChange}
                  chatBotId={bot.id}
                />
              ),
            },
          ]
        : [],
    ),
    // What a CLI turn changed in the bot's folder, right above its footer.
    ...changes.map((set) => ({
      seq: (turnEndSeqs.get(set.turnId) ?? set.seq) + 0.35,
      node: (
        <TurnChanges
          key={`d${set.turnId}`}
          files={set.files}
          truncated={set.truncated}
          onOpen={(path) => onOpenChanges(set.seq, path)}
        />
      ),
    })),
    ...finishedTimes.flatMap((time) =>
      noteTurns.has(time.turnId)
        ? []
        : [
            {
              seq: time.lastSeq + 0.4,
              node: (
                <TurnFooter
                  key={`w${time.turnId}`}
                  time={time}
                  copyText={replyTexts.get(time.turnId)}
                  onBranch={busy ? undefined : onBranch}
                  skill={offers?.turnId === time.turnId ? offers.skill : null}
                  onSaveSkill={onSaveSkill}
                />
              ),
            },
          ],
    ),
    ...(offers?.replies
      ? [
          {
            // The newest turn's, right under its footer.
            seq: (finishedTimes.at(-1)?.lastSeq ?? 0) + 0.45,
            node: <QuickReplies key="replies" replies={offers.replies} onSend={onSend} />,
          },
        ]
      : []),
    ...switches.map((change) => ({
      seq: change.seq,
      node: <EngineSwitchLine key={`s${change.seq}`} note={change.note} />,
    })),
    ...plans.map((plan) => ({
      seq: plan.firstSeq,
      node: <PlanCard key={`p${plan.turnId}`} plan={plan} />,
    })),
    ...notes.map((note) => ({
      seq: note.seq,
      node: <NoteLine key={`n${note.seq}`} title={note.from.title} text={note.text} />,
    })),
    ...nestedCards.top.map((card) => ({ seq: card.openedSeq, node: cardView(card, false) })),
    {
      // Right after the latest browser call, so the screen sits where the browsing happens.
      seq: (toolCalls.findLast((call) => isBrowserCall(call.name))?.firstSeq ?? Infinity) + 0.5,
      node: <AgentScreen key="screen" botId={bot.id} threadId={threadId} busy={busy} />,
    },
  ]

  const persistentMessages = new Set(
    settled.flatMap((message) =>
      (message.role === "user" && message.text.length > FOLD_CHARS) || message.status === "error"
        ? [message.firstSeq]
        : [],
    ),
  )

  return groupToolRuns(entries).map((entry): TranscriptRow => {
    if ("calls" in entry)
      return {
        seq: entry.seq,
        key: `r${entry.seq}`,
        content: <ToolRun key={`r${entry.seq}`} calls={entry.calls} loadDetail={toolDetail} />,
        keep: true,
        estimate: 30,
      }

    if ("call" in entry)
      return {
        seq: entry.seq,
        key: `t${entry.call.callId}`,
        content: (
          <ToolChip key={`t${entry.call.callId}`} call={entry.call} loadDetail={toolDetail} />
        ),
        keep: true,
        estimate: 30,
      }

    const { node } = entry
    const empty = !isValidElement(node)
    const assistant = !empty && node.type === BotMessage
    const user = !empty && node.type === UserMessage
    const footer = !empty && node.type === TurnFooter
    const key = empty ? String(entry.seq) : (node.key ?? String(entry.seq))

    return {
      seq: entry.seq,
      key,
      content: node,
      keep: persistentMessages.has(entry.seq) || (!user && !assistant && !footer),
      outline: user,
      estimate: assistant ? 230 : 44,
    }
  })
}

/** The reply still streaming: the hook's own split, or derived here for a side chat. */
function streamingReply(
  messages: readonly ChatMessage[],
  streaming: ChatMessage | null | undefined,
) {
  if (streaming !== undefined) return streaming

  const last = messages.at(-1)

  if (isUndefined(last) || last.role !== "assistant" || last.status !== "streaming") return null

  return last
}

/** The newest turn while it still runs: every turn before it has finished. */
function runningTurn(turnTimes: readonly TurnTime[]) {
  const newest = turnTimes.at(-1)

  return newest !== undefined && newest.endedAt === null ? newest : undefined
}

/** Places one row where its seq puts it, in the order `groupToolRuns` established. */
function insertRow(rows: readonly TranscriptRow[], row: TranscriptRow) {
  let lo = 0
  let hi = rows.length

  while (lo < hi) {
    const center = (lo + hi) >>> 1

    if ((rows[center]?.seq ?? 0) <= row.seq) lo = center + 1
    else hi = center
  }

  return [...rows.slice(0, lo), row, ...rows.slice(lo)]
}

/** The thread's items in event order; memoized so composer typing never rebuilds it. */
export const Timeline = memo(function Timeline({
  bot,
  threadId,
  busy,
  messages,
  settled,
  streaming,
  toolCalls,
  turnTimes,
  finishedTimes,
  plans,
  cards,
  toolDetail,
  answer,
  stop,
  onSend,
  onSaveSkill,
  onRetry,
  onBranch,
  onEdit,
  changes,
  onOpenChanges,
  switches,
  pinned,
  onTogglePin,
  notes,
  transcript,
}: {
  bot: Bot
  threadId: number
  busy: boolean
  messages: readonly ChatMessage[]
  /** `messages` without the streaming reply, from the thread hook; absent in a side chat. */
  settled?: readonly ChatMessage[] | undefined
  /** The reply still streaming, from the thread hook; absent in a side chat. */
  streaming?: ChatMessage | null | undefined
  toolCalls: readonly ToolCallView[]
  turnTimes: readonly TurnTime[]
  /** `turnTimes` without the running turn, from the thread hook; absent in a side chat. */
  finishedTimes?: readonly TurnTime[] | undefined
  plans: readonly PlanView[]
  cards: readonly ApprovalCard[]
  toolDetail: ToolDetailLoader
  answer: (input: AnswerInput) => Promise<void>
  stop: () => Promise<void>
  /** Sends text as the user's message: a quick reply or a `show` button. */
  onSend: (text: string) => void
  /** Asks the bot to write up the run it suggested keeping as a skill. */
  onSaveSkill: (skill: SkillSuggestion) => void
  /** Fills the composer to retry a failed reply: its request again, or a continuation. */
  onRetry: (failed: ChatMessage) => void
  /** Copies the chat up to a turn into a new chat and opens it; unset in a side chat. */
  onBranch?: ((turnId: number) => void) | undefined
  /** Edits the user's latest message in a branch cut just before it; unset in a side chat. */
  onEdit?: ((message: ChatMessage) => void) | undefined
  /** What each CLI turn changed in the bot's folder. */
  changes: readonly ChangesView[]
  /** Opens the Changes panel on a turn's change set, at one file or the first. */
  onOpenChanges: (seq: number, path: string | null) => void
  /** Turns that moved to a fallback engine. */
  switches: readonly EngineSwitchView[]
  /** Seqs of the bot's pinned messages. */
  pinned: ReadonlySet<number>
  /** Pins or unpins the message whose first event is `seq`. */
  onTogglePin: (seq: number) => void
  /** Notes side chats brought back into this chat. */
  notes: readonly ChatNote[]
  transcript?: Omit<Parameters<typeof TranscriptRows>[0], "rows"> | undefined
}) {
  const liveView = useLiveView(bot.id)
  const secrets = useBotSecretActions(bot.id)
  const provideSecret = secrets.provide

  // A text delta only moves the reply still streaming; the rows around it keep their identity.
  const liveReply = streamingReply(messages, streaming)
  const still = settled ?? (liveReply === null ? messages : messages.slice(0, -1))
  const runningTime = runningTurn(turnTimes)
  const finalTimes =
    finishedTimes ?? (runningTime === undefined ? turnTimes : turnTimes.slice(0, -1))

  const rows = useMemo(
    () =>
      settledRows({
        bot,
        threadId,
        busy,
        settled: still,
        toolCalls,
        finishedTimes: finalTimes,
        plans,
        cards,
        notes,
        switches,
        changes,
        pinned,
        toolDetail,
        answer,
        stop,
        onSend,
        onSaveSkill,
        onRetry,
        onBranch,
        onEdit,
        onOpenChanges,
        onTogglePin,
        openBrowser: liveView,
        provideSecret,
      }),
    [
      answer,
      bot,
      busy,
      cards,
      changes,
      finalTimes,
      liveView,
      notes,
      onBranch,
      onEdit,
      onOpenChanges,
      onRetry,
      onSaveSkill,
      onSend,
      onTogglePin,
      pinned,
      plans,
      provideSecret,
      still,
      stop,
      switches,
      threadId,
      toolCalls,
      toolDetail,
    ],
  )

  let list = rows

  if (liveReply !== null)
    list = insertRow(list, {
      seq: liveReply.firstSeq,
      key: `m${liveReply.firstSeq}`,
      content: (
        <BotMessage
          key={`m${liveReply.firstSeq}`}
          message={liveReply}
          bot={bot}
          ranTools={false}
          onRetry={onRetry}
          pinned={pinned.has(liveReply.firstSeq)}
          onTogglePin={onTogglePin}
        />
      ),
      keep: false,
      estimate: 230,
    })

  // Its footer runs on `startedAt` alone and reads nothing else while the turn is unfinished.
  if (runningTime !== undefined)
    list = insertRow(list, {
      seq: runningTime.lastSeq + 0.4,
      key: `w${runningTime.turnId}`,
      content: (
        <TurnFooter
          key={`w${runningTime.turnId}`}
          time={runningTime}
          copyText={undefined}
          onBranch={undefined}
          skill={null}
          onSaveSkill={onSaveSkill}
        />
      ),
      keep: false,
      estimate: 44,
    })

  if (!transcript) return list.map((row) => row.content)

  return <TranscriptRows rows={list} {...transcript} />
})
