import type {
  CalloutTone,
  ShowBlock,
  ShowBlocks as ShowBlockList,
  ShowListRow,
  VerdictTone,
} from "@vex/core/chat/reply-blocks"
import { cn } from "cn"

import { occurrenceKeys } from "@/shared/lib/occurrence-keys"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { CircleCheck, type IconComponent, Info, TriangleAlert } from "@/shared/ui/icons"
import { Markdown } from "@/shared/ui/markdown"

type BadgeVariant = "success" | "warning" | "error" | "secondary"

const VERDICT = {
  good: "success",
  warn: "warning",
  bad: "error",
  neutral: "secondary",
} as const satisfies Record<VerdictTone, BadgeVariant>

interface CalloutLook {
  icon: IconComponent
  box: string
  mark: string
}

const CALLOUT = {
  warn: { icon: TriangleAlert, box: "border-border bg-card", mark: "text-warning" },
  good: { icon: CircleCheck, box: "border-border bg-card", mark: "text-success" },
  info: { icon: Info, box: "border-border bg-card", mark: "text-muted-foreground" },
} as const satisfies Record<CalloutTone, CalloutLook>

/** Columns for 2, 3 or 4 headline numbers on a wide chat; two per row on a phone. */
const STAT_COLUMNS = ["sm:grid-cols-2", "sm:grid-cols-3", "sm:grid-cols-4"] as const

function BlockTitle({ title }: { title: string | undefined }) {
  return title ? <p className="text-xs font-medium text-muted-foreground">{title}</p> : null
}

function StatsBlock({ block }: { block: Extract<ShowBlock, { type: "stats" }> }) {
  const keys = occurrenceKeys(block.stats.map((stat) => stat.label))

  return (
    <section className="grid gap-1.5" aria-label={block.title}>
      <BlockTitle title={block.title} />
      <dl className={cn("grid grid-cols-2 gap-2", STAT_COLUMNS[block.stats.length - 2])}>
        {block.stats.map((stat, index) => (
          <div
            key={keys[index]}
            className="grid min-w-0 gap-0.5 rounded-lg border border-border bg-card px-3 py-2"
          >
            <dt className="text-xs break-words text-muted-foreground">{stat.label}</dt>
            <dd className="flex min-w-0 flex-wrap items-baseline gap-1.5">
              <span className="max-w-full text-lg leading-snug font-medium break-words tabular-nums">
                {stat.value}
              </span>
              {stat.delta ? (
                <span className="text-2xs text-muted-foreground tabular-nums">{stat.delta}</span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function ListRow({ row }: { row: ShowListRow }) {
  const label = row.url ? (
    <a
      href={row.url}
      target="_blank"
      rel="noreferrer"
      className="rounded-sm underline underline-offset-2 focus-visible:focus-ring"
    >
      {row.label}
    </a>
  ) : (
    row.label
  )

  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-md leading-relaxed">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="break-words">{label}</span>
        {row.detail ? <span className="text-xs text-muted-foreground">{row.detail}</span> : null}
      </div>
      {row.value ? <span className="max-w-full break-words tabular-nums">{row.value}</span> : null}
      {row.verdict ? (
        <Badge variant={VERDICT[row.verdict.tone]} className="mt-0.5">
          {row.verdict.text}
        </Badge>
      ) : null}
    </li>
  )
}

function ListBlock({ block }: { block: Extract<ShowBlock, { type: "list" }> }) {
  const keys = occurrenceKeys(block.rows.map((row) => row.label))

  return (
    <section className="grid gap-0.5" aria-label={block.title}>
      <BlockTitle title={block.title} />
      <ul className="divide-y">
        {block.rows.map((row, index) => (
          <ListRow key={keys[index]} row={row} />
        ))}
      </ul>
    </section>
  )
}

function CalloutBlock({ block }: { block: Extract<ShowBlock, { type: "callout" }> }) {
  const look = CALLOUT[block.tone]
  const Icon = look.icon

  return (
    <div className={cn("flex gap-2 rounded-lg border px-3 py-2 text-md leading-relaxed", look.box)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", look.mark)} aria-hidden="true" />
      <Markdown text={block.text} className="min-w-0" />
    </div>
  )
}

function ActionsBlock({
  block,
  onSend,
}: {
  block: Extract<ShowBlock, { type: "actions" }>
  onSend: (text: string) => void
}) {
  const keys = occurrenceKeys(block.actions.map((action) => action.label))

  return (
    <div className="flex flex-wrap gap-2">
      {block.actions.map((action, index) => (
        <Button
          key={keys[index]}
          variant="outline"
          size="xs"
          className="h-auto min-h-7 max-w-full bg-card px-2.5 py-1 text-start whitespace-normal"
          onClick={() => onSend(action.label)}
        >
          {action.label}
        </Button>
      ))}
    </div>
  )
}

function Block({ block, onSend }: { block: ShowBlock; onSend: (text: string) => void }) {
  if (block.type === "stats") return <StatsBlock block={block} />

  if (block.type === "list") return <ListBlock block={block} />

  if (block.type === "callout") return <CalloutBlock block={block} />

  return <ActionsBlock block={block} onSend={onSend} />
}

/**
 * The blocks a bot drew with `show`, under the call: headline numbers, lists with verdict tags,
 * callouts and buttons. A button sends its text as the user's message through `onSend`.
 */
export function ShowBlocks({
  blocks,
  onSend,
  className,
}: {
  blocks: ShowBlockList
  onSend: (text: string) => void
  className?: string
}) {
  const keys = occurrenceKeys(blocks.map((block) => block.type))

  return (
    <div className={cn("grid max-w-xl gap-3", className)}>
      {blocks.map((block, index) => (
        <Block key={keys[index]} block={block} onSend={onSend} />
      ))}
    </div>
  )
}
