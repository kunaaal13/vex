import type { Bot } from "@vex/core/bots/schema"
import type { Commitment } from "@vex/core/commitments/schema"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ChevronRight, ClipboardList } from "@/shared/ui/icons"

import { commitmentState } from "../../model/commitment-labels"

/** One commitment in a list: its bot, title, latest note and state; opens its details. */
export function CommitmentRow({
  item,
  bot,
  onOpen,
}: {
  item: Commitment
  bot: Bot | undefined
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover focus-visible:focus-ring-inset"
    >
      {bot ? (
        <BotAvatar avatar={bot.avatar} size={32} />
      ) : (
        <ClipboardList className="size-8 text-muted-foreground" aria-hidden="true" />
      )}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-md font-medium" title={item.title}>
          {item.title}
        </span>
        <span className="truncate text-xs text-muted-foreground" title={item.note}>
          {bot?.name ?? "Bot removed"} · {item.note}
        </span>
      </span>
      <span className="shrink-0 text-2xs text-muted-foreground">{commitmentState(item)}</span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )
}
