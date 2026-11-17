import type { PinnedMessage, ThreadSummary } from "@vex/core/protocol/bot-socket"
import { useState } from "react"

import { useBotPins } from "@/shared/api/bot-pins"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Pin, PinOff } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { IconTooltip } from "@/shared/ui/tooltip"

/**
 * The chat header's pin button: the count of pinned messages across the bot's chats, opening a
 * list. Picking one calls `onOpen` (jump to it, or open its chat). Hidden while nothing is pinned.
 */
export function PinsButton({
  botId,
  botName,
  chats,
  onOpen,
  showLabel = false,
}: {
  botId: number
  botName: string
  /** The bot's chats, for each pin's chat title; pins in archived chats are left out. */
  chats: readonly ThreadSummary[]
  onOpen: (pin: PinnedMessage) => void
  showLabel?: boolean
}) {
  const { pins, unpin } = useBotPins(botId)
  const [open, setOpen] = useState(false)

  const titles = new Map(chats.map((chat) => [chat.id, chat.title ?? "New chat"]))
  const shown = pins.filter((pin) => titles.has(pin.threadId))

  const remove = useActionMutation({
    mutationFn: (seq: number) => unpin(seq),
    errorMessage: "Could not unpin that message",
  })

  if (shown.length === 0) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <IconTooltip label="Pinned messages" side="bottom">
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 text-muted-foreground tabular-nums hover:text-foreground"
              aria-label={`Pinned messages: ${shown.length}`}
            />
          }
        >
          <Pin aria-hidden="true" />
          {showLabel ? "Pinned messages" : null}
          {shown.length}
        </PopoverTrigger>
      </IconTooltip>
      <PopoverContent align="end" className="w-80 gap-1 p-1.5">
        <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">Pinned</p>
        <ul className="grid max-h-96 gap-0.5 overflow-y-auto">
          {shown.map((pin) => (
            <li
              key={pin.seq}
              className="group/pin flex items-start gap-1 rounded-lg hover:bg-secondary"
            >
              <button
                type="button"
                className="grid min-w-0 flex-1 cursor-pointer gap-0.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => {
                  setOpen(false)
                  onOpen(pin)
                }}
              >
                <span className="line-clamp-2 text-sm break-words">{pin.excerpt || "Files"}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {pin.role === "assistant" ? botName : "You"} ·{titles.get(pin.threadId)}
                </span>
              </button>
              <IconTooltip label="Unpin">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="mt-1 mr-1 text-muted-foreground opacity-0 group-hover/pin:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                  aria-label="Unpin"
                  onClick={() => remove.mutate(pin.seq)}
                >
                  <PinOff aria-hidden="true" />
                </Button>
              </IconTooltip>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
