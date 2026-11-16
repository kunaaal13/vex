import type { RoomMessage } from "@vex/protocol/rooms"
import { useState } from "react"

import { Button } from "@/shared/ui/button"
import { Pin, PinOff } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { IconTooltip } from "@/shared/ui/tooltip"

/** The room's pinned messages, including ones outside the loaded history. */
export function RoomPins({
  messages,
  pinned,
  onOpen,
  onToggle,
}: {
  messages: readonly RoomMessage[]
  pinned: ReadonlySet<number>
  onOpen: (id: number) => void
  onToggle: (id: number) => void
}) {
  const [open, setOpen] = useState(false)
  const shown = messages.filter((message) => pinned.has(message.id)).toReversed()

  if (shown.length === 0) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <IconTooltip label="Pinned messages" side="bottom">
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 text-muted-foreground tabular-nums"
              aria-label={`Pinned messages: ${shown.length}`}
            />
          }
        >
          <Pin aria-hidden="true" />
          {shown.length}
        </PopoverTrigger>
      </IconTooltip>
      <PopoverContent align="end" className="w-80 gap-1 p-1.5">
        <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">Pinned</p>
        <ul className="grid max-h-96 gap-0.5 overflow-y-auto">
          {shown.map((message) => (
            <li
              key={message.id}
              className="group/pin flex items-start gap-1 rounded-lg hover:bg-secondary"
            >
              <button
                type="button"
                className="grid min-w-0 flex-1 cursor-pointer gap-0.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => {
                  setOpen(false)
                  onOpen(message.id)
                }}
              >
                <span className="line-clamp-2 text-sm break-words">{message.text || "Files"}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {message.botId === null ? "You" : message.name}
                </span>
              </button>
              <IconTooltip label="Unpin">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="mt-1 mr-1 text-muted-foreground opacity-0 group-hover/pin:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                  aria-label="Unpin message"
                  onClick={() => onToggle(message.id)}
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
