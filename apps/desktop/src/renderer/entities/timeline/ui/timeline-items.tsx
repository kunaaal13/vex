import { isHandoffTool } from "@vex/core/browser/browser-catalog"
import type { ApprovalCard } from "@vex/core/chat/cards"
import type { ToolCallDetail } from "@vex/core/chat/history-schema"
import type { PlanView } from "@vex/core/chat/plans"
import type { SkillSuggestion } from "@vex/core/chat/reply-blocks"
import {
  type Activity,
  activityOf,
  editLabel,
  failureReason,
  subagentReport,
  subagentRowItems,
  subagentStatus,
  subagentWaits,
  summarizeActivity,
  type ToolCallView,
} from "@vex/core/chat/tool-calls"
import { formatDuration, type TurnTime } from "@vex/core/chat/turn-times"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import { CONNECT_APP } from "@vex/core/plugins/schema"
import type { AnswerInput } from "@vex/core/rules/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import { memo, type ReactNode, type SyntheticEvent, useId, useState } from "react"

import { haptic } from "@/shared/lib/haptics"
import { occurrenceKeys } from "@/shared/lib/occurrence-keys"
import { Button } from "@/shared/ui/button"
import { CopyButton } from "@/shared/ui/copy-button"
import { IconButton } from "@/shared/ui/icon-button"
import {
  BookOpen,
  BellRing,
  BringBack,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  FileEdit,
  FileText,
  GitBranch,
  Globe,
  type IconComponent,
  ListChecks,
  Loader2,
  Monitor,
  RefreshCw,
  Search,
  Terminal,
  UsersRound,
  Wrench,
} from "@/shared/ui/icons"
import { Markdown } from "@/shared/ui/markdown"
import { TextDiff } from "@/shared/ui/text-diff"
import { IconTooltip } from "@/shared/ui/tooltip"
import { WorkingStatus } from "@/shared/ui/working-status"

import { ConnectAppCard } from "./connect-app-card"
import { HandoffCardView } from "./handoff-card"
import { QuestionCardView } from "./question-card"
import { type ProvideSecret, SecretCardView } from "./secret-card"

/** Timeline items sit under the bot's text, past its 28px avatar and the 12px gap. */
const INDENT = "ml-10"

/** A running call spins; a failed one says so and why; a finished one shows nothing extra. */
function CallStatus({ call }: { call: ToolCallView }) {
  if (call.status === "running") {
    return <Loader2 className="size-3 shrink-0 animate-spin" aria-label="running" />
  }

  if (call.status === "ok") return null

  const reason = failureReason(call.output)

  return (
    <>
      <span className="shrink-0 text-destructive">failed</span>
      {reason ? <span className="min-w-0 truncate text-muted-foreground">· {reason}</span> : null}
    </>
  )
}

/** Fetches a call's whole input and result, for a chip whose events carried previews. */
export type ToolDetailLoader = (call: ToolCallView) => Promise<ToolCallDetail>

/** A call's whole input and result once fetched, and the status it was fetched at. */
type LoadedDetail =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; detail: ToolCallDetail; status: ToolCallView["status"] }
  | { kind: "failed"; message: string }

const CODE =
  "max-h-64 overflow-auto rounded-lg bg-chat-code-surface px-3 py-2 font-mono text-2xs break-all whitespace-pre-wrap"

/**
 * A call's body when its row is opened: an edit's diffs, a command with its output, or the
 * arguments and result (previews until `loaded` has the whole).
 */
function CallDetails({ call, loaded }: { call: ToolCallView; loaded: LoadedDetail }) {
  const detail = loaded.kind === "loaded" && loaded.status === call.status ? loaded.detail : call
  const activity = activityOf(call)

  if (activity === "edit" && call.diffs.length > 0) {
    return (
      <div className="mt-1.5 mb-1 grid max-w-2xl gap-2">
        {call.diffs.map((diff) => (
          <div key={diff.path} className="overflow-hidden rounded-lg border border-border-light">
            <TextDiff path={diff.path} oldText={diff.oldText} newText={diff.newText} />
          </div>
        ))}
      </div>
    )
  }

  const notes = (
    <>
      {loaded.kind === "loading" ? <p className="text-2xs">Loading the whole call…</p> : null}
      {loaded.kind === "failed" ? (
        <p className="text-2xs text-destructive">{loaded.message}</p>
      ) : null}
    </>
  )

  if (activity === "run") {
    return (
      <div className="mt-1.5 mb-1 grid max-w-2xl gap-1.5">
        <pre className={CODE}>
          <span className="text-muted-foreground select-none">$ </span>
          {callLabel(call)}
          {detail.output ? `\n\n${detail.output}` : null}
        </pre>
        {notes}
      </div>
    )
  }

  return (
    <div className="mt-1.5 mb-1 grid max-w-2xl gap-1.5">
      <pre className={CODE}>{detail.input}</pre>
      {detail.output === null ? null : <pre className={CODE}>{detail.output}</pre>}
      {notes}
    </div>
  )
}

/** One glyph per kind of work, so a run reads at a glance. */
const ACTIVITY_ICON = {
  read: FileText,
  edit: FileEdit,
  run: Terminal,
  search: Search,
  fetch: Globe,
  browse: Monitor,
  other: Wrench,
} satisfies Record<Activity, IconComponent>

/**
 * A call's line: an edit by the files it changed ("Edited notes.md"), else a CLI's own title
 * ("Read a.ts", a command), else "Used <tool>".
 */
function callLabel(call: ToolCallView): string {
  const edit = activityOf(call) === "edit" ? editLabel(call.diffs) : null

  if (edit) return edit

  // CLIs quote or backtick a command in its title; the row shows it bare.
  const title = call.name.replaceAll("`", "").replace(/^"(.*)"$/s, "$1")

  return call.kind ? title : `Used ${toolLabel(call.name)}`
}

const ROW =
  "group/row flex w-full max-w-full min-w-0 cursor-pointer list-none items-center gap-2 rounded-md border-b border-border-light px-1.5 py-1.25 text-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring [&::-webkit-details-marker]:hidden"

/** The disclosure mark at a row's end: shown on hover or while open. */
function RowChevron() {
  return (
    <ChevronRight
      className="size-3 shrink-0 opacity-0 transition-[rotate,opacity] group-open:rotate-90 group-open:opacity-100 group-hover/row:opacity-100"
      aria-hidden="true"
    />
  )
}

/**
 * One tool call as a quiet line between messages: its kind's glyph and what it did; opens to the
 * diff, the command's output, or the input and result. A `clipped` call's events carried
 * previews, so opening it fetches the whole with `loadDetail`.
 */
export const ToolChip = memo(function ToolChip({
  call,
  nested = false,
  loadDetail,
}: {
  call: ToolCallView
  nested?: boolean
  loadDetail?: ToolDetailLoader | undefined
}) {
  const [loaded, setLoaded] = useState<LoadedDetail>({ kind: "idle" })
  const [hasOpened, setHasOpened] = useState(false)

  async function onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open) return

    setHasOpened(true)

    const fresh = loaded.kind === "loaded" && loaded.status === call.status

    if (!call.clipped || !loadDetail || fresh) return

    if (loaded.kind === "loading") return

    setLoaded({ kind: "loading" })

    try {
      const detail = await loadDetail(call)

      setLoaded({ kind: "loaded", detail, status: call.status })
    } catch (cause) {
      setLoaded({ kind: "failed", message: errorMessage(cause, "Could not load the whole call") })
    }
  }

  const activity = activityOf(call)
  const Icon = ACTIVITY_ICON[activity]
  const deferDiff = activity === "edit" && call.diffs.length > 0 && !hasOpened

  return (
    <details
      className={cn(!nested && INDENT, "group min-w-0")}
      onToggle={(event) => void onToggle(event)}
    >
      <summary className={ROW}>
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{callLabel(call)}</span>
        <CallStatus call={call} />
        <RowChevron />
      </summary>
      {deferDiff ? null : <CallDetails call={call} loaded={loaded} />}
    </details>
  )
})

/** A bot's progress update (`notify_me`): a quiet line between messages, with no details to open. */
export function ProgressLine({ text }: { text: string }) {
  return (
    <p
      className={cn(
        INDENT,
        "flex min-w-0 items-start gap-1.5 py-0.5 text-xs text-muted-foreground",
      )}
    >
      <BellRing className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  )
}

/**
 * A note a side chat brought back: a quiet line naming the side chat, with what it found. Not a
 * message: the bot reads it on its next turn.
 */
export function NoteLine({ title, text }: { title: string; text: string }) {
  return (
    <div
      className={cn(
        INDENT,
        "grid min-w-0 gap-0.5 border-l-2 border-border-light py-0.5 pl-2.5 text-xs text-muted-foreground",
      )}
    >
      <p className="flex min-w-0 items-center gap-1.5 font-medium">
        <BringBack className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">From the side chat “{title}”</span>
      </p>
      <p className="min-w-0 break-words whitespace-pre-line">{text}</p>
    </div>
  )
}

/**
 * A turn moved to a fallback engine ("Switched to Codex · Claude Code hit its limit"): a quiet
 * divider between what the engines wrote.
 */
export function EngineSwitchLine({ note }: { note: string }) {
  return (
    <p className={cn(INDENT, "flex min-w-0 items-center gap-2 py-1 text-xs text-muted-foreground")}>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 text-center text-balance">{note}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
    </p>
  )
}

/** No cards inside any subagent row. */
const NO_CARDS: ReadonlyMap<string, readonly ApprovalCard[]> = new Map()

/**
 * A call that started a CLI subagent: its task and a live status ("Running · 4 steps", "Done in 1m
 * 12s"); opens to the subagent's own calls (from `steps`, by call id), the cards they asked (from
 * `cards`, drawn by `renderCard` under their step) and its report. It stays open while a card in
 * it waits.
 */
export function SubagentRun({
  call,
  steps,
  nested = false,
  loadDetail,
  cards = NO_CARDS,
  renderCard,
}: {
  call: ToolCallView
  steps: ReadonlyMap<string, readonly ToolCallView[]>
  nested?: boolean
  loadDetail?: ToolDetailLoader | undefined
  cards?: ReadonlyMap<string, readonly ApprovalCard[]>
  renderCard?: ((card: ApprovalCard) => ReactNode) | undefined
}) {
  const [opened, setOpened] = useState(false)

  const own = steps.get(call.callId) ?? []
  const items = subagentRowItems(own, renderCard ? (cards.get(call.callId) ?? []) : [])
  const report = call.output ? subagentReport(call.output) : ""
  const waiting = renderCard !== undefined && subagentWaits(call.callId, steps, cards)

  return (
    <details
      className={cn(!nested && INDENT, "group min-w-0")}
      open={opened || waiting}
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className={ROW}>
        <UsersRound className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{call.subagent?.task || "Subagent"}</span>
        <span
          className={cn(
            "shrink-0 text-muted-foreground tabular-nums",
            call.status === "failed" && "text-destructive",
          )}
        >
          {subagentStatus(call, own.length)}
        </span>
        {call.status === "running" ? (
          <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden="true" />
        ) : null}
        <RowChevron />
      </summary>
      <div className="mt-0.5 ml-1.5 grid min-w-0 border-l border-border-light pl-3">
        {items.map((item) => {
          if (item.kind === "card") return renderCard?.(item.card)

          const step = item.call

          return step.subagent ? (
            <SubagentRun
              key={step.callId}
              call={step}
              steps={steps}
              nested
              loadDetail={loadDetail}
              cards={cards}
              renderCard={renderCard}
            />
          ) : (
            <ToolChip key={step.callId} call={step} nested loadDetail={loadDetail} />
          )
        })}
        {report ? (
          <Markdown text={report} className="mt-1.5 mb-1 max-w-2xl text-sm text-muted-foreground" />
        ) : null}
      </div>
    </details>
  )
}

/**
 * Several finished calls in a row as one line of what was done ("Read 2 files, ran 3 commands");
 * opens to each call.
 */
export function ToolRun({
  calls,
  loadDetail,
}: {
  calls: readonly ToolCallView[]
  loadDetail?: ToolDetailLoader | undefined
}) {
  const kinds = new Set(calls.map(activityOf))
  const [only] = kinds
  const Icon = kinds.size === 1 && only ? ACTIVITY_ICON[only] : Wrench

  return (
    <details className={cn(INDENT, "group min-w-0")}>
      <summary className={ROW}>
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{summarizeActivity(calls, toolLabel)}</span>
        <RowChevron />
      </summary>
      <div className="mt-0.5 ml-1.5 grid min-w-0 border-l border-border-light pl-3">
        {calls.map((call) => (
          <ToolChip key={call.callId} call={call} nested loadDetail={loadDetail} />
        ))}
      </div>
    </details>
  )
}

/**
 * A card the bot waits on: a browser handoff (`browser_handoff`, `browser_teach`), a secret
 * request, an app connection or a question (`ask_user`). `openBrowser` gives a handoff card its Live View link;
 * `provideSecret` lets a secret card save the value; `botId` links it to that bot's keys.
 */
export function ApprovalCardView({
  openBrowser,
  provideSecret,
  botId,
  ...props
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
  onStop?: () => void
  shortcuts?: boolean
  openBrowser?: ((threadId: number) => Promise<string>) | undefined
  provideSecret?: ProvideSecret | undefined
  botId?: number | undefined
  /** Drawn inside a subagent's row, under the step that asked: no indent of its own. */
  nested?: boolean
}) {
  if (props.card.action === REQUEST_SECRET.name) {
    return (
      <SecretCardView
        card={props.card}
        onAnswer={props.onAnswer}
        provideSecret={provideSecret}
        botId={botId}
      />
    )
  }

  if (props.card.action === ASK_USER.name) {
    return (
      <QuestionCardView card={props.card} onAnswer={props.onAnswer} shortcuts={props.shortcuts} />
    )
  }

  if (props.card.action === CONNECT_APP.name && botId !== undefined) {
    return <ConnectAppCard botId={botId} card={props.card} onAnswer={props.onAnswer} />
  }

  if (isHandoffTool(props.card.action)) {
    return <HandoffCardView card={props.card} onAnswer={props.onAnswer} openBrowser={openBrowser} />
  }

  // Other actions are legacy card records.
  return null
}

/**
 * Shown while the bot works but has not started writing: its live reasoning, under the working
 * loader unless `status` is off (the chat page's turn footer already shows it).
 */
export function ThinkingBubble({
  reasoning,
  status = true,
}: {
  reasoning: string
  status?: boolean
}) {
  const lastLine = reasoning.trim().split("\n").at(-1)?.slice(-160) ?? ""

  if (!status && !lastLine) return null

  return (
    <div className={cn(INDENT, "grid gap-1")}>
      {status ? <WorkingStatus /> : null}
      {lastLine ? (
        <p className="truncate text-xs text-muted-foreground italic">{lastLine}</p>
      ) : null}
    </div>
  )
}

const PLAN_ICON = {
  pending: <Circle className="size-3.5 shrink-0 text-muted-foreground" aria-label="to do" />,
  in_progress: <CircleDot className="size-3.5 shrink-0 text-warning" aria-label="doing" />,
  completed: <CircleCheck className="size-3.5 shrink-0 text-success" aria-label="done" />,
} as const

/** A CLI's plan for the turn: its steps and how far along it is. Updates in place as it works. */
export function PlanCard({ plan }: { plan: PlanView }) {
  const done = plan.entries.filter((entry) => entry.status === "completed").length
  const planKeys = occurrenceKeys(plan.entries.map((entry) => entry.content))

  return (
    <div className={INDENT}>
      <div className="grid max-w-xl gap-2 rounded-xl border p-3">
        <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <ListChecks className="size-3.5" aria-hidden="true" />
          Plan · {done} of {plan.entries.length} done
        </p>
        <ol className="grid gap-1.5">
          {plan.entries.map((entry, index) => (
            <li key={planKeys[index]} className="flex items-start gap-2 text-sm">
              <span className="mt-0.5">{PLAN_ICON[entry.status]}</span>
              <span
                className={cn(
                  "min-w-0",
                  entry.status === "completed" && "text-muted-foreground line-through",
                )}
              >
                {entry.content}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

/** The footer's icon buttons: always shown, quiet until hovered. */
const FOOTER_ACTION = "text-muted-foreground hover:text-foreground"

/**
 * "Save as skill" in a turn's footer, after the bot suggested keeping the run (`skill_suggest`);
 * its reason is the tooltip's description, and the button's described-by text for a screen reader,
 * which never hears a tooltip. Pressing it asks the bot to write the skill up with `skill_save`.
 */
function SaveSkillButton({
  skill,
  onSave,
}: {
  skill: SkillSuggestion
  onSave: (skill: SkillSuggestion) => void
}) {
  const reasonId = useId()

  return (
    <>
      <IconTooltip label="Save as skill" description={skill.reason}>
        <Button
          variant="ghost"
          size="xs"
          aria-describedby={reasonId}
          className={cn(FOOTER_ACTION, "h-6 px-1.5 text-2xs")}
          onClick={() => onSave(skill)}
        >
          <BookOpen aria-hidden="true" className="size-3" />
          Save as skill
        </Button>
      </IconTooltip>
      <span id={reasonId} hidden>
        {skill.reason}
      </span>
    </>
  )
}

/**
 * One quiet line under a turn: "Worked for 1m 4s" — nothing at all when the turn ended within a
 * second, because a turn stopped before it started did no work to time — then (once it finished)
 * copy the reply and branch from here, and "Save as skill" when the bot suggested one (`skill`).
 * A running turn ticks in place without re-rendering the chat.
 */
export function TurnFooter({
  time,
  copyText,
  onBranch,
  skill,
  onSaveSkill,
}: {
  time: TurnTime
  /** The turn's reply, for the copy button. */
  copyText?: string | undefined
  onBranch?: ((turnId: number) => void) | undefined
  skill?: SkillSuggestion | null | undefined
  onSaveSkill?: ((skill: SkillSuggestion) => void) | undefined
}) {
  const finished = time.endedAt !== null

  if (!finished) {
    return <WorkingStatus since={time.startedAt} className={cn(INDENT, "-mt-2")} />
  }

  return (
    <div className={cn(INDENT, "-mt-2 flex h-6 items-center gap-0.5")}>
      <p className="mr-1.5 text-2xs text-muted-foreground tabular-nums">
        {time.endedAt !== null && !time.failed && time.endedAt - time.startedAt >= 1000
          ? `Worked for ${formatDuration(time.endedAt - time.startedAt)}`
          : null}
        {time.endedAt !== null && time.failed
          ? `Stopped after ${formatDuration(time.endedAt - time.startedAt)}`
          : null}
      </p>
      {finished && copyText ? (
        <CopyButton
          text={copyText}
          label="Copy reply"
          className={cn(FOOTER_ACTION, "size-7 rounded-md transition-colors sm:size-7")}
        />
      ) : null}
      {finished && onBranch ? (
        <IconButton
          label="Branch from here"
          description="A new chat with everything up to this point"
          size="xs"
          className={cn(FOOTER_ACTION, "size-7 sm:size-7")}
          onClick={() => onBranch(time.turnId)}
        >
          <GitBranch className="size-3" />
        </IconButton>
      ) : null}
      {finished && skill && onSaveSkill ? (
        <SaveSkillButton skill={skill} onSave={onSaveSkill} />
      ) : null}
    </div>
  )
}

/**
 * Replies the bot suggested (`suggest_replies`), under its newest cleanly finished reply. Tapping
 * one sends it as the user's message, which starts a new turn and so clears them.
 */
export function QuickReplies({
  replies,
  onSend,
}: {
  replies: readonly string[]
  onSend: (text: string) => void
}) {
  return (
    <fieldset className={cn(INDENT, "-mt-2 flex flex-wrap gap-1.5")}>
      <legend className="sr-only">Suggested replies</legend>
      {replies.map((reply) => (
        <Button
          key={reply}
          variant="outline"
          size="xs"
          corners="capsule"
          className="px-2.5"
          onClick={() => {
            haptic()
            onSend(reply)
          }}
        >
          {reply}
        </Button>
      ))}
    </fieldset>
  )
}
