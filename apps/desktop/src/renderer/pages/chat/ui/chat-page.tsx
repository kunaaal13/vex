import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { attachmentSupport } from "@vex/core/attachments/support"
import type { Bot } from "@vex/core/bots/schema"
import type { ApprovalCard } from "@vex/core/chat/cards"
import { canRevertFrom, type ChangesView } from "@vex/core/chat/changes"
import { asksBeforeResuming } from "@vex/core/chat/cold-cache"
import type { EngineSwitchView } from "@vex/core/chat/engine-fallback"
import type { ChatMessage } from "@vex/core/chat/messages"
import { nextPromptPlan, nextPromptText } from "@vex/core/chat/next-prompt"
import type { PlanView } from "@vex/core/chat/plans"
import type { SkillSuggestion } from "@vex/core/chat/reply-blocks"
import { retryPlan, turnRanTools } from "@vex/core/chat/retry"
import type { PinnedMessage, ThreadSummary } from "@vex/core/chat/schema"
import { type ChatNote, sideQuestion } from "@vex/core/chat/side-chats"
import {
  nestSubagentCards,
  nestSubagentSteps,
  reactionsBySeq,
  type ToolCallView,
} from "@vex/core/chat/tool-calls"
import { latestTurnOffers } from "@vex/core/chat/turn-offers"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { readUserError } from "@vex/core/chat/user-errors"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import { withoutCliNotices } from "@vex/core/engines/acp-events"
import { engineById } from "@vex/core/engines/catalog"
import { chatRunnerId } from "@vex/core/projects/chat-runner"
import type { Project } from "@vex/core/projects/schema"
import { isQuietReply } from "@vex/core/routines/watch"
import type { AnswerInput } from "@vex/core/rules/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { isUndefined } from "@vex/core/shared/guards"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { NOTIFY_ME, notifyMeMessage } from "@vex/core/tools/notify-me"
import { PIN_MESSAGE } from "@vex/core/tools/pin-message"
import {
  REACT,
  saveAsSkillPrompt,
  SHOW,
  SKILL_SUGGEST,
  SUGGEST_REPLIES,
} from "@vex/core/tools/reply-tools"
import { cn } from "cn"
import {
  type FormEvent,
  isValidElement,
  lazy,
  memo,
  type ReactNode,
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { projectsOfBot, WorksIn } from "@/entities/project"
import {
  ApprovalCardView,
  NoteLine,
  PlanCard,
  QuickReplies,
  ShowBlocks,
  EngineSwitchLine,
  ProgressLine,
  SubagentRun,
  ThinkingBubble,
  ToolChip,
  type ToolDetailLoader,
  ToolRun,
  TurnFooter,
} from "@/entities/timeline"
import { MessageAttachments, PendingFiles, useComposer } from "@/features/attachments"
import { ChatLinkTag } from "@/features/chat-link"
import { ChatOutline, turnAnchor } from "@/features/chat-outline"
import { ChangesPanel, type ChangesTarget, TurnChanges } from "@/features/code-changes"
import { FindInChat } from "@/features/find-in-chat"
import { PinsButton, PinToggle } from "@/features/pinned-messages"
import { GitActions } from "@/features/project-git"
import { RoleChangeLine } from "@/features/role-change"
import { useBotPins } from "@/shared/api/bot-pins"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useBotThread } from "@/shared/api/bot-thread"
import { type BotThreads, useBotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useLiveView } from "@/shared/api/live-view"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import { canUseCloudCli, type SessionUser } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useDesktopWindowing } from "@/shared/hooks/use-desktop-windowing"
import { useDraftStash } from "@/shared/hooks/use-draft-stash"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import { useLatest } from "@/shared/hooks/use-latest"
import type { SendMessage } from "@/shared/hooks/use-message-draft"
import { useNextPromptSetting } from "@/shared/hooks/use-next-prompt-setting"
import { useShowingChat } from "@/shared/hooks/use-showing-chat"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { saveDraft } from "@/shared/lib/drafts"
import { recallHistory } from "@/shared/lib/prompt-recall"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { Delayed } from "@/shared/ui/delayed"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import {
  ArrowUpRight,
  BringBack,
  FileEdit,
  Folder,
  GitCompare,
  MessageSquarePlus,
  MessageSquareText,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Settings,
  SideChat,
  Users,
} from "@/shared/ui/icons"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { Markdown } from "@/shared/ui/markdown"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import type { SlashAction } from "@/shared/ui/prompt-editor"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import { StashChip } from "@/shared/ui/stash-chip"
import { TagsContext, tagMap } from "@/shared/ui/tag"
import { toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

import { useCliCommands } from "../api/cli-commands"
import { useNextPrompt } from "../api/next-prompt"
import { createChatDrafts } from "../model/chat-branching"
import { droppedFrom, revertBeforeRewind, type Rewind } from "../model/chat-rewind"
import { groupToolRuns, type TimelineEntry, turnReplyTexts } from "../model/chat-timeline"
import { useSecondOpinion } from "../model/second-opinion"
import { AgentScreen, isBrowserCall } from "./agent-screen"
import { ChatPlaceRow } from "./chat-place-row"
import { ConnectionStrip } from "./connection-strip"
import { FailedReplyNote } from "./failed-reply"
import { QueuePanel } from "./queue-panel"
import { QuoteSelection } from "./quote-selection"
import { ReplyAnnouncement } from "./reply-announcement"
import { ConclusionsMessage, GuestMessage } from "./second-opinion-messages"
import type { SideTimeline } from "./side-chat-panel"
import { ChatSwitcher, NewChatButton } from "./thread-list"
import { RapidTranscriptScroll, TranscriptRows, type TranscriptRow } from "./transcript-rows"

/*
 * Everything below the transcript — the side panel, the second-opinion pieces, the revert prompt,
 * the advanced-mode model ring and picker, and the strips — is loaded by the state that shows it,
 * so none of it is on the chat's first paint.
 */
const SideChatPanel = lazy(() =>
  import("./side-chat-panel").then((module) => ({ default: module.SideChatPanel })),
)
const SecondOpinionDialog = lazy(() =>
  import("./second-opinion-dialog").then((module) => ({ default: module.SecondOpinionDialog })),
)
const SecondOpinionStrip = lazy(() =>
  import("./second-opinion-strip").then((module) => ({ default: module.SecondOpinionStrip })),
)
const RevertFilesDialog = lazy(() =>
  import("./revert-files-dialog").then((module) => ({ default: module.RevertFilesDialog })),
)
const ContextRing = lazy(() =>
  import("./context-ring").then((module) => ({ default: module.ContextRing })),
)
const BotModelPicker = lazy(() =>
  import("@/features/model-picker").then((module) => ({ default: module.BotModelPicker })),
)
const HtmlViews = lazy(() =>
  import("@/features/attachments").then((module) => ({ default: module.HtmlViews })),
)
const ColdResumeStrip = lazy(() =>
  import("./cold-resume-strip").then((module) => ({ default: module.ColdResumeStrip })),
)
const UsageLimitStrip = lazy(() =>
  import("./usage-limit-strip").then((module) => ({ default: module.UsageLimitStrip })),
)

/** Marks a message's row with its seq, so a pin can scroll to it. */
const MESSAGE_ATTRIBUTE = "data-message-seq"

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
      className={cn("group/user group/message flex justify-end gap-1", SETTLED)}
    >
      <PinToggle
        pinned={pinned}
        onToggle={() => onTogglePin(message.firstSeq)}
        className="self-end"
      />
      <div
        className={cn(
          "relative grid max-w-[75%] min-w-0 gap-1 rounded-lg border border-border bg-secondary px-3.5 py-2.5 text-[14px]",
          reaction && "mb-2.5",
        )}
      >
        <MessageAttachments attachments={message.attachments} />
        {message.text ? (
          <Markdown
            variant="user"
            text={message.text}
            className={cn(
              "text-[14px] leading-5 [overflow-wrap:anywhere]",
              long && !open && "line-clamp-6",
            )}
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
        {reaction ? (
          <span className="absolute -bottom-3 left-2 grid h-6 min-w-6 place-items-center rounded-full border border-border-light bg-background px-1 text-sm leading-none shadow-xs">
            <span aria-hidden="true">{reaction}</span>
            <span className="sr-only">The bot reacted with {reaction}</span>
          </span>
        ) : null}
      </div>
      {onEdit ? (
        <IconTooltip label="Edit and resend in a new branch">
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-7 self-end rounded-lg text-muted-foreground opacity-0 transition-colors duration-150 group-hover/user:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 sm:size-7 pointer-coarse:opacity-100"
            aria-label="Edit and resend in a new branch"
            onClick={() => onEdit(message)}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </IconTooltip>
      ) : null}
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
      className={cn("group/message flex gap-3", message.status !== "streaming" && SETTLED)}
    >
      {rapid ? (
        <span aria-hidden="true" className="size-[28px] shrink-0" />
      ) : (
        <BotAvatar avatar={bot.avatar} size={28} />
      )}
      <div className="min-w-0 flex-1 pt-1">
        {failure ? (
          <>
            {failure.reply ? (
              <Markdown text={withoutCliNotices(failure.reply)} className="text-[13px] leading-5" />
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
            className="text-[13px] leading-5"
          />
        )}
      </div>
      {message.status === "streaming" ? null : (
        <PinToggle pinned={pinned} onToggle={() => onTogglePin(message.firstSeq)} />
      )}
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
 * The chat's size and how long it sat idle when sending now should ask first
 * (`asksBeforeResuming`), else null.
 */
function coldResumeOf(
  context: { used: number } | null,
  turnTimes: readonly TurnTime[],
  busy: boolean,
  now: number,
): { contextTokens: number; idleMs: number } | null {
  const contextTokens = context?.used ?? null
  const lastTurnEndedAt = busy ? null : (turnTimes.at(-1)?.endedAt ?? null)

  if (contextTokens === null || lastTurnEndedAt === null) return null

  if (!asksBeforeResuming({ contextTokens, lastTurnEndedAt, now })) return null

  return { contextTokens, idleMs: now - lastTurnEndedAt }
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
const Timeline = memo(function Timeline({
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

/** The bot's newest action, for the header: waiting, the tool it is using, writing or thinking. */
function activityLine({
  waiting,
  messages,
  running,
}: {
  waiting: boolean
  messages: readonly ChatMessage[]
  /** The current turn's running tool call, if any. */
  running: ToolCallView | undefined
}): string {
  if (waiting) return "waiting for you"

  if (running) return `using ${toolLabel(running.name)}…`

  return messages.at(-1)?.status === "streaming" ? "writing…" : "thinking…"
}

/**
 * The composer's hint: while a question card waits, a message answers it; while a reply runs,
 * a message queues.
 */
function composerHint(name: string, asking: boolean, busy: boolean): string {
  if (asking) return `Answer ${name}'s question…`

  if (busy) return `Queue a message for ${name}…`

  return `Message ${name}…`
}

/** What Vector's empty chat says about it (its role is instructions, not an introduction). */
const VECTOR_INTRO =
  "I set up Vex for you: new bots, routines, skills, rooms and connections. Tell me what you need."

/**
 * A new chat: the bot, what it is for, the projects it works in, and starter prompts to fill
 * the composer with.
 */
function EmptyState({
  bot,
  projects,
  onPrompt,
}: {
  bot: Bot
  /** The projects whose team includes the bot. */
  projects: readonly Project[]
  onPrompt: (text: string) => void
}) {
  const intro =
    bot.kind === "vector"
      ? VECTOR_INTRO
      : bot.role || "No role yet. Give it one in the bot's settings."

  return (
    <div className="relative grid flex-1 place-items-center overflow-hidden p-8">
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_70%_60%_at_50%_45%,#000_25%,transparent_75%)]" />
      <div className="relative grid w-full max-w-lg justify-items-center gap-3 text-center">
        <BotAvatar avatar={bot.avatar} size={80} />
        <h2
          className={cn(
            "leading-tight",
            bot.kind === "vector"
              ? "font-pixel text-2xl font-normal"
              : "font-display text-xl font-medium tracking-[-0.02em]",
          )}
        >
          {bot.name}
        </h2>
        <p className="line-clamp-2 text-md text-pretty whitespace-pre-line text-muted-foreground">
          {intro}
        </p>
        <WorksIn projects={projects} className="justify-center" />
        {bot.starterPrompts.length > 0 ? (
          <div className="mt-3 grid w-full gap-2">
            {bot.starterPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onPrompt(prompt)}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-md transition-colors hover:border-foreground/20 hover:bg-secondary focus-visible:focus-ring"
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
  at,
}: {
  user: SessionUser
  botId: number
  threadId: number | undefined
  /** Text for the composer, from an "Ask Vector" link. */
  ask?: string | undefined
  /** A message to scroll to once the chat shows it (a pin's seq). */
  at?: number | undefined
}) {
  const botList = useQuery(hubQueries.bots(user.id))
  const chats = useBotThreads(botId)

  const bot = botList.data?.find((candidate) => candidate.id === botId)

  // The asked-for chat if it still exists, else the most recent one that is not a side chat: a
  // `/btw` fork is newer than its parent, and opening it full page would hide the parent.
  const current =
    chats.threads?.find((thread) => thread.id === threadId) ??
    chats.threads?.find((thread) => !thread.side) ??
    chats.threads?.[0] ??
    null

  if ((botList.isError && !bot) || (chats.error && !chats.threads)) {
    return (
      <div data-route-focus className="grid flex-1 place-content-center gap-3 p-8" role="alert">
        <p>{errorMessage(botList.error ?? chats.error, "Could not load this chat.")}</p>
        <Button
          onClick={() => {
            void botList.refetch()
            void chats.retry()
          }}
        >
          Retry
        </Button>
      </div>
    )
  }

  if (!bot) {
    return (
      <div
        data-route-focus
        className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground"
      >
        {botList.isPending ? (
          <Delayed>Loading…</Delayed>
        ) : (
          <Link to="/bots/new" className="hover:text-foreground">
            This bot no longer exists. Create one
          </Link>
        )}
      </div>
    )
  }

  return (
    <section data-route-focus className="flex min-h-0 flex-1" aria-label={bot.name}>
      {current ? (
        <Conversation
          key={current.id}
          user={user}
          bot={bot}
          thread={current}
          chats={chats}
          ask={ask}
          at={at}
        />
      ) : (
        <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
          <Delayed>Loading chats…</Delayed>
        </div>
      )}
    </section>
  )
}

/** The docked side chat: a new one waiting for its first question, or an open one. */
type SideOpen = { kind: "new" } | { kind: "open"; thread: ThreadSummary }

/** A side chat's timeline has no change sets of its own: files change from the main chat. */
const NO_CHANGES: readonly ChangesView[] = []

/** One chat with the bot, live. */
function Conversation({
  user,
  bot,
  thread,
  chats,
  ask,
  at,
}: {
  user: SessionUser
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  ask?: string | undefined
  at?: number | undefined
}) {
  const botId = bot.id

  const {
    messages,
    settled,
    streaming,
    cards,
    toolCalls,
    reasoning,
    error,
    retry,
    reconnect,
    send,
    answer,
    busy,
    connection,
    queue,
    stop,
    steer,
    unqueue,
    updateQueued,
    resumeQueue,
    limit,
    dismissLimit,
    setLimitResume,
    plans,
    context,
    turnTimes,
    finishedTimes,
    liveTurnTimes,
    hasEarlier,
    loading,
    loadingEarlier,
    loadEarlier,
    loadThrough,
    loadNewer,
    history: viewingHistory,
    cancelHistory,
    showLatest,
    outline,
    loadOutline,
    turnOf,
    trim,
    toolDetail,
    changes,
    switches,
    changesPatch,
    revertFiles,
    undoRevertFiles,
    notes,
  } = useBotThread(botId, thread.id)

  const navigate = useNavigate()
  const facts = useModelFacts(bot.engineId, bot.model)
  const [advanced] = useAdvancedMode()
  const { available: nativeWindowing, allowed: windowing } = useDesktopWindowing()
  const [finding, setFinding] = useState(false)
  const [changesTarget, setChangesTarget] = useState<ChangesTarget | null>(null)
  // The docked side chat: `new` until its first question forks this chat.
  const [side, setSide] = useState<SideOpen | null>(null)
  // A branch or an edit waiting on "Revert files too?".
  const [rewind, setRewind] = useState<Rewind | null>(null)
  const changeSets = useLatest(changes)
  const latestChanges = changes.at(-1)
  const chatChanged = latestChanges?.chatFiles.length ?? 0

  // Stable, so the memoized timeline does not re-render for it.
  const openTurnChanges = useCallback(
    (seq: number, path: string | null) => setChangesTarget({ seq, scope: "turn", path }),
    [],
  )
  const secondOpinion = useSecondOpinion(botId, thread.id)
  const roster = useQuery(hubQueries.bots(user.id))
  const projects = useQuery(hubQueries.projects(user.id))
  // A project chat's breadcrumb starts at its project.
  const chatProject = projects.data?.find((item) => item.id === thread.project?.projectId)
  // The composer's text when "Second opinion" was picked; null keeps the dialog closed.
  const [askingGuest, setAskingGuest] = useState<string | null>(null)
  const guestBots = (roster.data ?? []).filter((candidate) => candidate.kind === "bot")
  const cliCommands = useCliCommands(bot)
  const tags = useTags({ bot, commands: cliCommands })
  const pins = useBotPins(botId)

  useShowingChat(botId, thread.id)

  const support = attachmentSupport(bot.engineId, bot.model, facts)
  const cliBot = engineById(bot.engineId)?.kind === "cli"
  const cloud = canUseCloudCli(user)
  const runnerId = chatRunnerId(thread.runner, bot.runnerId)
  const runners = useQuery({
    ...hubQueries.runners(user.id),
    enabled: cliBot && runnerId !== null,
    refetchInterval: false,
  })
  // Only a loaded list proving the pinned id is gone counts: a pending or failed list, an unpinned
  // chat (cloud or this computer) and a runner that is merely offline say nothing about removal.
  const runnerRemoved =
    runnerId !== null &&
    runners.isSuccess &&
    runners.data?.some((runner) => runner.id === runnerId) === false
  const runnerMissing = cliBot && ((!cloud && runnerId === null) || runnerRemoved)
  // Set by "Compact first" for the one send it starts.
  const compactNext = useRef(false)
  // Sending into a long, idle chat waits here for Resume, Compact first or Start fresh.
  const [coldAsk, setColdAsk] = useState<{ contextTokens: number; idleMs: number } | null>(null)

  const sendDraft = useCallback<SendMessage>(
    (text, attachments, clientId) => {
      const compact = compactNext.current

      compactNext.current = false

      return send(text, attachments, clientId, compact)
    },
    [send],
  )

  const composer = useComposer({
    userId: user.id,
    key: `bot:${botId}:${thread.id}`,
    send: sendDraft,
    accept: support.accept,
  })

  const { files, draft, setDraft } = composer
  const stash = useDraftStash(user.id, `bot:${botId}:${thread.id}`, draft, setDraft)
  // `settled` holds every sent prompt and keeps its identity while a reply streams.
  const history = useMemo(() => recallHistory(settled), [settled])

  const startOpinion = useActionMutation({
    mutationFn: secondOpinion.start,
    onSuccess: () => setDraft(""),
    errorMessage: "Could not start the second opinion",
  })

  const continueOpinion = useActionMutation({
    mutationFn: secondOpinion.continueRound,
    errorMessage: "Could not continue the second opinion",
  })

  const closeOpinion = useActionMutation({
    mutationFn: secondOpinion.close,
    errorMessage: "Could not close the second opinion",
  })

  const sendText = useActionMutation({
    mutationFn: async (text: string) => send(text),
    errorMessage: "Could not send that message",
  })

  const saveSkill = useActionMutation({
    mutationFn: async (skill: SkillSuggestion) => send(saveAsSkillPrompt(skill.name)),
    errorMessage: "Could not ask the bot to save a skill",
  })

  // A side chat opened from the list brings back from its header, like from the panel.
  const bringBackHere = useActionMutation({
    mutationFn: () => chats.bringBack(thread.id),
    loadingMessage: "Bringing back what the side chat found…",
    successMessage: "Added a note to the chat it came from",
    errorMessage: "Could not bring this side chat back",
  })

  const openSideChat = useActionMutation({
    mutationFn: (text: string) => chats.openSide(thread.id, text),
    onSuccess: (opened) => setSide({ kind: "open", thread: opened }),
    errorMessage: "Could not open a side chat",
  })

  // Stable for the memoized rows: reads the newest messages through a ref, not a closure.
  const latestMessages = useRef(messages)
  const latestCalls = useRef(toolCalls)

  useEffect(() => {
    latestMessages.current = messages
    latestCalls.current = toolCalls
  }, [messages, toolCalls])

  const retryReply = useCallback(
    (failed: ChatMessage) => {
      const plan = retryPlan(failed, latestMessages.current, latestCalls.current)

      if (plan) setDraft(plan.text)
    },
    [setDraft],
  )

  const branchChat = useActionMutation({
    mutationFn: (turnId: number) => chats.branch(thread.id, turnId),
    onSuccess: (branch) =>
      navigate({ to: "/bots/$botId", params: { botId }, search: { thread: branch.id } }),
    successMessage: "Branched into a new chat",
    errorMessage: "Could not branch this chat",
  })

  const chatDrafts = createChatDrafts({
    create: chats.create,
    branch: (throughTurnId) => chats.branch(thread.id, throughTurnId),
    saveDraft: (destinationId, text) => saveDraft(user.id, `bot:${botId}:${destinationId}`, text),
  })
  const editInBranch = useActionMutation({
    mutationFn: (message: ChatMessage) =>
      chatDrafts.edit(message, latestMessages.current[0]?.turnId, hasEarlier),
    onSuccess: (branch) => {
      void navigate({ to: "/bots/$botId", params: { botId }, search: { thread: branch.id } })
    },
    successMessage: "Edit your message in this branch, then send it",
    errorMessage: "Could not branch to edit this message",
  })

  // "Start fresh": the draft moves to a new chat, ready to send there.
  const startFresh = useActionMutation({
    mutationFn: (text: string) => chatDrafts.startFresh(text),
    onSuccess: (fresh) => {
      setDraft("")
      void navigate({ to: "/bots/$botId", params: { botId }, search: { thread: fresh.id } })
    },
    successMessage: "Your message is in a new chat. Send it when ready",
    errorMessage: "Could not start a new chat",
  })

  const editTurn = editInBranch.mutate
  const branchTurn = branchChat.mutate
  const sendMutate = sendText.mutate
  const sendHere = useCallback((text: string) => sendMutate(text), [sendMutate])
  const saveMutate = saveSkill.mutate
  const saveSkillHere = useCallback((skill: SkillSuggestion) => saveMutate(skill), [saveMutate])

  const togglePin = useActionMutation({
    mutationFn: (seq: number) => (pins.pinned.has(seq) ? pins.unpin(seq) : pins.pin(seq)),
    errorMessage: "Could not change the pin",
  })

  const togglePinMutate = togglePin.mutate
  const togglePinHere = useCallback((seq: number) => togglePinMutate(seq), [togglePinMutate])
  const pinnedSeqs = pins.pinned

  // A side chat draws like this one, minus branching and file changes; its retries and skill
  // offers send straight into it, since its composer is its own.
  const sideTimeline = useCallback<SideTimeline>(
    ({ scroller: sideScroller, followingEnd: sideFollowingEnd, ...view }) => (
      <Timeline
        bot={bot}
        {...view}
        transcript={
          nativeWindowing
            ? {
                scroller: sideScroller,
                followingEnd: sideFollowingEnd,
                expanded: !windowing || finding,
                reveal: null,
              }
            : undefined
        }
        onSaveSkill={(skill) => view.onSend(saveAsSkillPrompt(skill.name))}
        onRetry={(failed) => {
          const plan = retryPlan(failed, view.messages, view.toolCalls)

          if (plan) view.onSend(plan.text)
        }}
        changes={NO_CHANGES}
        onOpenChanges={() => undefined}
        pinned={pinnedSeqs}
        onTogglePin={togglePinHere}
      />
    ),
    [bot, finding, nativeWindowing, pinnedSeqs, togglePinHere, windowing],
  )

  const rewindNow = useCallback(
    (next: Rewind) => {
      if (next.kind === "edit") editTurn(next.message)
      else branchTurn(next.turnId)
    },
    [editTurn, branchTurn],
  )

  // A plain toast, not a mutation: Undo still works once the page has moved to the branch.
  const undoRevert = useCallback(() => {
    toast.promise(undoRevertFiles(), {
      loading: "Putting the files back…",
      success: "Files put back as they were",
      error: (cause: unknown) => ({
        message: "Could not undo the revert",
        description: errorMessage(cause, "Try again."),
      }),
    })
  }, [undoRevertFiles])

  // The folder comes back first; a failed revert leaves the chat where it is.
  const revertThenRewind = useActionMutation({
    mutationFn: (next: Rewind) =>
      revertBeforeRewind(next, {
        revertFiles: async (fromTurnId) => {
          await revertFiles(fromTurnId)
        },
        rewind: rewindNow,
      }),
    loadingMessage: "Reverting files…",
    successMessage: "Files reverted",
    successAction: () => ({ label: "Undo", onClick: undoRevert }),
    successDuration: 15_000,
    errorMessage: "Could not revert the files",
  })

  const revertAndRewind = revertThenRewind.mutate

  // Ask about the files only when a dropped turn changed some that can be put back.
  const rewindOrAsk = useCallback(
    (next: Rewind) => {
      const revertable = canRevertFrom(changeSets.current, droppedFrom(next))

      if (revertable) setRewind(next)
      else rewindNow(next)
    },
    [changeSets, rewindNow],
  )

  const editHere = useCallback(
    (message: ChatMessage) => rewindOrAsk({ kind: "edit", message }),
    [rewindOrAsk],
  )
  const branchHere = useCallback(
    (turnId: number) => rewindOrAsk({ kind: "branch", turnId }),
    [rewindOrAsk],
  )
  const [revealSeq, setRevealSeq] = useState<number | null>(null)

  const revealTurn = (seq: number) => {
    if (!nativeWindowing) return false

    setRevealSeq(seq)

    return messages.some((message) => message.firstSeq === seq)
  }

  const {
    scroller,
    content,
    atEnd,
    pinned: followingEnd,
    jump,
    release,
  } = useStickToBottom(messages.length > 0)
  const returningToLatest = useRef(false)
  // Older pages arrive as whole turns, so the first message moves whenever earlier ones load.
  const holdScroll = useKeepScrollOnPrepend(scroller, messages[0]?.firstSeq, MESSAGE_ATTRIBUTE)

  useEffect(() => {
    if (viewingHistory || !returningToLatest.current) return

    returningToLatest.current = false
    jump()
  }, [viewingHistory, jump])

  function jumpToLatest() {
    if (!viewingHistory) {
      showLatest()
      jump()

      return
    }

    returningToLatest.current = true
    showLatest()
  }

  const knownTags = useMemo(() => tagMap(tags), [tags])

  // Only the running turn's calls count: a call an interrupted turn left "running" would
  // otherwise pin the header line to it.
  const currentTurn = messages.at(-1)?.turnId
  const runningCall = busy
    ? toolCalls.findLast((call) => call.turnId === currentTurn && call.status === "running")
    : undefined

  // Working but not writing yet, and not waiting on the user: show the thinking bubble.
  const thinking =
    busy &&
    messages.at(-1)?.status !== "streaming" &&
    !cards.some((card) => card.state === "open") &&
    !runningCall

  const waiting = busy && cards.some((card) => card.state === "open")
  const asking = cards.some((card) => card.state === "open" && card.action === ASK_USER.name)
  const activity = activityLine({ waiting, messages, running: runningCall })

  const [suggestOn] = useNextPromptSetting()
  const promptPlan =
    suggestOn && !viewingHistory
      ? nextPromptPlan({
          times: turnTimes,
          calls: toolCalls,
          waiting: cards.some((card) => card.state === "open"),
          busy,
        })
      : null
  const generated = useNextPrompt(
    botId,
    thread.id,
    promptPlan && !promptPlan.reply ? promptPlan.turnId : null,
  )
  const suggestion = nextPromptText(promptPlan, generated)
  // The list is newest activity first, so this is the side chat the header reopens.
  const latestSide = chats.threads?.find((chat) => chat.side?.parentId === thread.id)
  const canFork = turnTimes.some((time) => time.endedAt !== null)
  const sideThread =
    side?.kind === "open"
      ? (chats.threads?.find((chat) => chat.id === side.thread.id) ?? side.thread)
      : null

  const attemptedPin = useRef<number | null>(null)
  const pinRetry = useRef(false)
  const pinTimer = useRef<number | null>(null)
  const [pinAttempt, setPinAttempt] = useState(0)
  const [failedPin, setFailedPin] = useState<number | null>(null)

  useEffect(
    () => () => {
      if (pinTimer.current !== null) window.clearTimeout(pinTimer.current)
    },
    [],
  )

  const clearPinTimer = useCallback(() => {
    if (pinTimer.current !== null) {
      window.clearTimeout(pinTimer.current)
      pinTimer.current = null
    }
  }, [])

  // A pin may point outside the live window; load its turn before clearing the link.
  useEffect(() => {
    if (isUndefined(at)) {
      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()

      return
    }

    if (attemptedPin.current !== null && attemptedPin.current !== at) {
      cancelHistory()
      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()
    }

    const row = scroller.current?.querySelector(`[${MESSAGE_ATTRIBUTE}="${at}"]`)

    if (row) {
      if (loadingEarlier) cancelHistory()

      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()
      release()
      row.scrollIntoView({ block: "center" })

      void navigate({
        to: "/bots/$botId",
        params: { botId },
        search: { thread: thread.id },
        replace: true,
      })

      return
    }

    const turnId = turnOf(at)

    // A pin outside the window needs the outline to find its turn; this runs again once it loads.
    if (turnId === null) loadOutline()

    if (turnId === null || loadingEarlier || (attemptedPin.current === at && !pinRetry.current))
      return

    const retrying = pinRetry.current

    // Replay or paging may still be running; wait for it to settle before concluding the pin
    // is missing. The timer is only a fallback in case no state change re-runs this effect.
    if (retrying && loading) return

    if (retrying) clearPinTimer()

    attemptedPin.current = at
    pinRetry.current = false
    setFailedPin(null)
    release()
    void loadThrough(turnId).then((loaded) => {
      clearPinTimer()

      if (loaded || attemptedPin.current !== at) return

      if (retrying) {
        setFailedPin(at)

        return
      }

      pinRetry.current = true
      pinTimer.current = window.setTimeout(() => setPinAttempt((value) => value + 1), 3000)
    })
  }, [
    at,
    failedPin,
    pinAttempt,
    messages,
    turnOf,
    loadOutline,
    loading,
    loadingEarlier,
    loadThrough,
    clearPinTimer,
    cancelHistory,
    scroller,
    release,
    botId,
    thread.id,
    navigate,
  ])

  // `?ask=` filled the composer once; drop it from the URL so a reload does not fill it again.
  useEffect(() => {
    if (ask === undefined) return

    if (ask) setDraft(ask)

    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { thread: thread.id },
      replace: true,
    })
  }, [ask, botId, thread.id, navigate, setDraft])

  function showEarlier() {
    holdScroll()
    void loadEarlier()
  }

  function submit() {
    if (runnerMissing) return

    if (viewingHistory) jumpToLatest()

    const question = files.items.length === 0 ? sideQuestion(draft) : null

    // `/btw <question>` asks it in a side chat; a bare `/btw` opens an empty one.
    if (question !== null) {
      setDraft("")

      if (question) openSideChat.mutate(question)
      else setSide({ kind: "new" })

      return
    }

    const cold = composer.canSend ? coldResumeOf(context, liveTurnTimes, busy, Date.now()) : null

    if (cold) {
      setColdAsk(cold)

      return
    }

    void composer.submit()
  }

  function resume() {
    setColdAsk(null)
    void composer.submit()
  }

  async function compactFirst() {
    setColdAsk(null)
    compactNext.current = true

    try {
      await composer.submit()
    } finally {
      compactNext.current = false
    }
  }

  function freshChat() {
    setColdAsk(null)
    startFresh.mutate(draft)
  }

  function openPin(pin: PinnedMessage) {
    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { thread: pin.threadId, at: pin.seq },
    })
  }

  async function startChat() {
    const fresh = await chats.create()

    await navigate({ to: "/bots/$botId", params: { botId }, search: { thread: fresh.id } })
  }

  // What `/` can do in this chat, besides skills and the CLI's commands.
  const slashActions: SlashAction[] = [
    {
      id: "new-chat",
      label: "New chat",
      detail: `Start fresh with ${bot.name}`,
      icon: MessageSquarePlus,
      keywords: "clear reset start",
      run: () => void startChat(),
    },
    ...(support.reason === null
      ? [
          {
            id: "attach",
            label: "Attach files",
            detail: support.hint ?? "Images, PDFs and text",
            icon: Paperclip,
            keywords: "upload file image",
            run: files.openPicker,
          },
        ]
      : []),
    ...(latestChanges
      ? [
          {
            id: "changes",
            label: "Review changes",
            detail: `What this chat changed in ${chatProject?.name ?? "Home"}`,
            icon: GitCompare,
            keywords: "diff files",
            run: () => setChangesTarget({ seq: latestChanges.seq, scope: "chat", path: null }),
          },
        ]
      : []),
    ...(bot.kind === "bot" && !secondOpinion.opinion
      ? [
          {
            id: "second-opinion",
            label: "Second opinion",
            detail: "Bring in another bot or model as a read-only guest",
            icon: Users,
            keywords: "review guest compare consult",
            // What is typed so far is the question; the slash command itself is already gone.
            run: () => setAskingGuest(draft),
          },
        ]
      : []),
    ...(canFork
      ? [
          {
            id: "side-chat",
            label: "Side chat",
            detail: "Ask on the side while this chat keeps going · /btw",
            icon: SideChat,
            keywords: "btw aside fork question",
            run: () => setSide({ kind: "new" }),
          },
        ]
      : []),
    {
      id: "settings",
      label: "Bot settings",
      detail: "Engine, permissions, skills and memory",
      icon: Settings,
      keywords: "configure",
      run: () => void navigate({ to: "/bots/$botId/settings", params: { botId } }),
    },
  ]

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    submit()
  }

  return (
    // Tags (skills, servers) in every message of this chat show as pills.
    <TagsContext value={knownTags}>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" {...files.dropProps}>
          <input {...files.inputProps} />
          <ReplyAnnouncement messages={outline} name={bot.name} turn={liveTurnTimes.at(-1)} />
          {files.dragging ? (
            <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-brand/60 bg-background/80 text-md font-medium backdrop-blur-sm">
              Drop files to attach them
            </div>
          ) : null}
          <header
            data-app-bar
            className="flex h-(--app-header-height) shrink-0 items-center gap-1 px-3 transition-[padding] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] max-md:pl-1.5"
          >
            <SidebarTrigger className="md:hidden" />
            <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-1">
              {chatProject ? (
                <>
                  <Link
                    to="/projects/$projectId"
                    params={{ projectId: chatProject.id }}
                    className="flex min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 py-1 text-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    title={`${chatProject.name}'s page`}
                  >
                    <Folder aria-hidden="true" className="size-4 shrink-0" />
                    <span className="truncate">{chatProject.name}</span>
                  </Link>
                  <span aria-hidden="true" className="text-muted-foreground">
                    /
                  </span>
                </>
              ) : null}
              <div className="flex max-w-[35%] min-w-0 items-center gap-2 px-1.5 py-1">
                <span className="shrink-0">
                  <BotAvatar avatar={bot.avatar} size={24} />
                </span>
                <h1 className="truncate text-md font-medium" title={bot.name}>
                  {bot.name}
                </h1>
              </div>
              <span aria-hidden="true" className="text-muted-foreground">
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
            <NewChatButton bot={bot} chats={chats} />
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1.5 rounded-full border border-border-light bg-secondary px-3 text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground aria-expanded:bg-selection aria-expanded:text-foreground sm:h-8"
                    aria-label="More chat actions"
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" />
                <span className="hidden sm:inline">More</span>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 gap-1 p-2">
                {chatChanged > 0 && latestChanges ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      setChangesTarget({ seq: latestChanges.seq, scope: "chat", path: null })
                    }
                  >
                    <FileEdit aria-hidden="true" />
                    {chatChanged} changed
                  </Button>
                ) : null}
                {thread.side ? (
                  <IconTooltip
                    label="Fold a short note of what you found into the chat it came from"
                    side="bottom"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1.5 text-muted-foreground hover:text-foreground"
                      disabled={busy || bringBackHere.isPending}
                      onClick={() => bringBackHere.mutate()}
                    >
                      <BringBack aria-hidden="true" />
                      Bring back
                    </Button>
                  </IconTooltip>
                ) : null}
                {latestSide && !side ? (
                  <IconTooltip label="Open the latest side chat" side="bottom">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start text-muted-foreground hover:text-foreground"
                      onClick={() => setSide({ kind: "open", thread: latestSide })}
                    >
                      <SideChat aria-hidden="true" />
                      Open side chat
                    </Button>
                  </IconTooltip>
                ) : null}
                {!thread.side && (advanced || thread.link !== null) ? (
                  <div className="flex items-center gap-2">
                    <ChatLinkTag botId={botId} threadId={thread.id} link={thread.link} />
                    {!thread.link ? (
                      <span className="text-xs text-muted-foreground">
                        Follow an issue or pull request
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <PinsButton
                  botId={botId}
                  botName={bot.name}
                  chats={chats.threads ?? []}
                  onOpen={openPin}
                  showLabel
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start text-muted-foreground hover:text-foreground"
                  render={<Link to="/bots/$botId/settings" params={{ botId }} />}
                >
                  <Settings aria-hidden="true" />
                  Bot settings
                </Button>
              </PopoverContent>
            </Popover>
          </header>
          <FindInChat
            className="absolute top-[calc(var(--app-header-height)+0.5rem)] right-3 z-20"
            onOpenChange={setFinding}
          />

          {chats.error ? (
            <div role="alert" className="px-4 text-md text-destructive">
              Could not refresh chats. Showing the last loaded list.
              <Button variant="ghost" onClick={() => void chats.retry()}>
                Retry
              </Button>
            </div>
          ) : null}

          {messages.length === 0 ? (
            <EmptyState
              bot={bot}
              projects={projectsOfBot(projects.data ?? [], botId)}
              onPrompt={setDraft}
            />
          ) : (
            <div className="@container relative flex min-h-0 flex-1 flex-col">
              <section
                ref={scroller}
                className="relative flex-1 overflow-y-auto mask-[linear-gradient(to_bottom,transparent,black_1.5rem)] [&:has([data-transcript-windowed])]:[overflow-anchor:none]"
                aria-label="Conversation"
              >
                <div
                  ref={content}
                  className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-5 py-6 pr-4 pl-12 text-[13px] leading-5 @min-[52rem]:pl-4"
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
                  <Timeline
                    bot={bot}
                    threadId={thread.id}
                    busy={busy}
                    messages={messages}
                    settled={settled}
                    streaming={streaming}
                    toolCalls={toolCalls}
                    turnTimes={turnTimes}
                    finishedTimes={finishedTimes}
                    plans={plans}
                    cards={cards}
                    toolDetail={toolDetail}
                    answer={answer}
                    stop={stop}
                    onSend={sendHere}
                    onSaveSkill={saveSkillHere}
                    onRetry={retryReply}
                    onBranch={branchHere}
                    onEdit={editHere}
                    changes={changes}
                    switches={switches}
                    onOpenChanges={openTurnChanges}
                    pinned={pins.pinned}
                    onTogglePin={togglePinHere}
                    notes={notes}
                    transcript={
                      nativeWindowing
                        ? {
                            scroller,
                            followingEnd,
                            expanded: !windowing || finding,
                            reveal: at ?? revealSeq,
                            onTrim: trim,
                          }
                        : undefined
                    }
                  />
                  {viewingHistory ? (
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
                      {loadingEarlier ? "Loading newer messages…" : "Load newer messages"}
                    </Button>
                  ) : null}
                  {!viewingHistory && thinking ? (
                    <ThinkingBubble reasoning={reasoning} status={false} />
                  ) : null}
                </div>
              </section>
              <ChatOutline
                outline={outline}
                shown={messages}
                turnTimes={turnTimes}
                scroller={scroller}
                atEnd={!viewingHistory && atEnd}
                loading={loadingEarlier}
                pinned={pins.pinned}
                onTogglePin={togglePinHere}
                onJump={release}
                onLoadThrough={loadThrough}
                onReveal={revealTurn}
                onOpen={loadOutline}
                revealSeq={revealSeq}
                observeWindow={nativeWindowing}
              />
              <JumpToLatest
                visible={viewingHistory || !atEnd}
                onJump={jumpToLatest}
                className={viewingHistory ? "right-4 left-auto translate-x-0" : undefined}
              />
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

          <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <form
              className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-1.5"
              onSubmit={onSubmit}
            >
              {error ? (
                <div className="text-md text-destructive" role="alert">
                  <p>{error}</p>
                  <Button variant="ghost" onClick={() => void retry()}>
                    Refresh chat status
                  </Button>
                </div>
              ) : null}
              {!isUndefined(at) && failedPin === at ? (
                <div className="text-md text-destructive" role="alert">
                  <p>Could not open this bookmark.</p>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      attemptedPin.current = null
                      setFailedPin(null)
                    }}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
              {connection === "open" ? null : (
                <ConnectionStrip connection={connection} busy={busy} onRetry={reconnect} />
              )}
              {composer.error ? (
                <p className="text-md text-destructive" role="alert">
                  {composer.error}
                </p>
              ) : null}
              {stash.stashed ? <StashChip onRestore={stash.restore} /> : null}
              <div>
                {/* Where the chat works, over the trays that hang off the composer's top edge,
                    so the composer's own row keeps to mode, model and send. */}
                {cliBot &&
                (!cloud || advanced || thread.project !== null || thread.runner !== null) ? (
                  <ChatPlaceRow
                    bot={bot}
                    thread={thread}
                    chats={chats}
                    cloud={cloud}
                    started={messages.length > 0}
                    busy={busy}
                  />
                ) : null}
                {runnerMissing && (messages.length > 0 || bot.runsOnly) ? (
                  <p className="px-1.5 pb-1.5 text-xs text-muted-foreground">
                    This chat needs a computer.{" "}
                    {messages.length > 0 && thread.runner !== null ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void startChat()}
                      >
                        Start a new chat
                      </Button>
                    ) : (
                      <Link
                        to="/bots/$botId/settings/engine"
                        params={{ botId }}
                        className={QUIET_LINK}
                      >
                        Choose a computer in bot settings
                      </Link>
                    )}
                  </p>
                ) : null}
                {coldAsk ? (
                  <Suspense fallback={null}>
                    <ColdResumeStrip
                      contextTokens={coldAsk.contextTokens}
                      idleMs={coldAsk.idleMs}
                      onResume={resume}
                      onCompact={() => void compactFirst()}
                      onFresh={freshChat}
                      onDismiss={() => setColdAsk(null)}
                    />
                  </Suspense>
                ) : null}
                {secondOpinion.opinion ? (
                  <Suspense fallback={null}>
                    <SecondOpinionStrip
                      opinion={secondOpinion.opinion}
                      hostName={bot.name}
                      onContinue={() => continueOpinion.mutate()}
                      onClose={() => closeOpinion.mutate()}
                    />
                  </Suspense>
                ) : null}
                {limit ? (
                  <Suspense fallback={null}>
                    <UsageLimitStrip
                      limit={limit}
                      onAutoResume={(on) => void setLimitResume(on)}
                      onDismiss={() => void dismissLimit()}
                    />
                  </Suspense>
                ) : null}
                <QueuePanel
                  queue={queue}
                  onSteer={(id) => void steer(id)}
                  onRemove={(id) => void unqueue(id)}
                  onEdit={updateQueued}
                  onResume={() => void resumeQueue()}
                />
                <Composer
                  value={draft}
                  onChange={setDraft}
                  onSubmit={submit}
                  label={`Message ${bot.name}`}
                  placeholder={composerHint(bot.name, asking, busy)}
                  suggestion={suggestion}
                  canSend={
                    composer.canSend &&
                    !runnerMissing &&
                    connection !== "ended" &&
                    connection !== "disabled"
                  }
                  attach={{
                    onClick: files.openPicker,
                    disabled: support.reason !== null,
                    tooltip: support.reason ?? support.hint ?? "Attach files",
                  }}
                  onPaste={files.onPaste}
                  onLongPaste={files.addPastedText}
                  history={history}
                  tags={tags}
                  actions={slashActions}
                  above={
                    files.items.length > 0 || files.error ? <PendingFiles files={files} /> : null
                  }
                  sendLabel={busy ? "Queue" : "Send"}
                  onStop={busy ? () => void stop() : undefined}
                  trailing={
                    advanced ? (
                      <>
                        <Suspense fallback={null}>
                          <ContextRing context={context} windowSize={facts?.context ?? null} />
                        </Suspense>
                        <Suspense fallback={null}>
                          <BotModelPicker bot={bot} />
                        </Suspense>
                      </>
                    ) : null
                  }
                />
              </div>
            </form>
          </div>
        </div>
        {side ? (
          <Suspense fallback={null}>
            <SideChatPanel
              userId={user.id}
              botId={botId}
              parent={thread}
              side={sideThread}
              openSide={(text) => chats.openSide(thread.id, text)}
              bringBack={chats.bringBack}
              onOpened={(opened) => setSide({ kind: "open", thread: opened })}
              onClose={() => setSide(null)}
              timeline={sideTimeline}
            />
          </Suspense>
        ) : null}
        {changesTarget ? (
          <Suspense fallback={null}>
            <ChangesPanel
              botId={botId}
              changes={changes}
              target={changesTarget}
              onTarget={setChangesTarget}
              onClose={() => setChangesTarget(null)}
              load={changesPatch}
              footer={
                thread.project ? (
                  <GitActions botId={botId} threadId={thread.id} chat={thread.project} />
                ) : null
              }
            />
          </Suspense>
        ) : null}
      </div>
      {askingGuest === null ? null : (
        <Suspense fallback={null}>
          <SecondOpinionDialog
            open
            host={bot}
            bots={guestBots}
            question={askingGuest}
            onStart={(request) => {
              setAskingGuest(null)
              startOpinion.mutate(request)
            }}
            onCancel={() => setAskingGuest(null)}
          />
        </Suspense>
      )}
      {rewind === null ? null : (
        <Suspense fallback={null}>
          <RevertFilesDialog
            rewind={rewind}
            onKeep={(next) => {
              setRewind(null)
              rewindNow(next)
            }}
            onRevert={(next) => {
              setRewind(null)
              revertAndRewind(next)
            }}
            onCancel={() => setRewind(null)}
          />
        </Suspense>
      )}
    </TagsContext>
  )
}
