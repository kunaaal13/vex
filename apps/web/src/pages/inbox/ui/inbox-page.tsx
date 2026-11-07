import { groupInbox } from "@kriyabot/chat/inbox"
import type { InboxItem, InboxKind } from "@kriyabot/protocol/inbox"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  CircleAlert,
  Clock,
  Loader2,
  type LucideIcon,
  MessageSquareText,
  ShieldQuestion,
  TriangleAlert,
} from "lucide-react"

import { useHub } from "@/shared/api/hub"
import { BotAvatar } from "@/shared/ui/bot-avatar"

const KIND: Record<InboxKind, { label: string; icon: LucideIcon; tone: string }> = {
  card: { label: "Waiting for your OK", icon: ShieldQuestion, tone: "text-amber-500" },
  limit: { label: "Usage limit", icon: Clock, tone: "text-amber-500" },
  routine: { label: "Routine paused", icon: TriangleAlert, tone: "text-amber-500" },
  working: { label: "Working", icon: Loader2, tone: "text-emerald-500" },
  unread: { label: "New reply", icon: MessageSquareText, tone: "text-sky-500" },
  failed: { label: "Failed", icon: CircleAlert, tone: "text-destructive" },
}

/** Everything across the user's bots that needs them, is running, or finished while they were away. */
export function InboxPage() {
  const { state } = useHub()
  const sections = groupInbox(state.inbox)

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl gap-6 p-4 sm:p-8">
        <header className="grid gap-1 border-b pb-4">
          <h1 className="text-xl font-semibold tracking-tight">Inbox</h1>
          <p className="text-sm text-muted-foreground">
            What your bots need from you first, then what they are working on and what they finished
            while you were away.
          </p>
        </header>
        {sections.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            All clear. Nothing needs you, and no replies are waiting.
          </p>
        ) : null}
        {sections.map((section) => (
          <section key={section.title} className="grid gap-2" aria-label={section.title}>
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {section.title} · {section.items.length}
            </h2>
            <ul className="divide-y rounded-xl border">
              {section.items.map((item) => (
                <InboxRow
                  key={`${item.kind}:${item.botId}:${item.threadId}:${item.at}`}
                  item={item}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}

function InboxRow({ item }: { item: InboxItem }) {
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === item.botId)
  const kind = KIND[item.kind]
  const Icon = kind.icon

  return (
    <li>
      <Link
        to="/bots/$botId"
        params={{ botId: item.botId }}
        search={{ thread: item.threadId }}
        className="flex items-start gap-3 p-3 transition-colors hover:bg-accent"
      >
        {bot ? <BotAvatar avatar={bot.avatar} size={32} /> : null}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <span className="font-medium">{bot?.name ?? "A bot"}</span>
            <span className="truncate text-muted-foreground">· {item.threadTitle}</span>
          </span>
          <span className="line-clamp-2 text-sm text-muted-foreground">{item.text}</span>
        </span>
        <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", kind.tone)}>
          <Icon
            className={cn("size-3.5", item.kind === "working" && "animate-spin")}
            aria-hidden="true"
          />
          {kind.label}
        </span>
      </Link>
    </li>
  )
}
