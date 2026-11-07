import type { ThreadQueue } from "@kriyabot/protocol/bot-socket"
import { CornerDownRight, Play, X } from "lucide-react"

import { Button } from "@/shared/ui/button"

/**
 * Messages waiting for the running turn, joined to the top of the composer. Steer sends one now
 * (the running turn stops for it); a paused queue (after Stop or a failure) waits for Resume.
 */
export function QueuePanel({
  queue,
  onSteer,
  onRemove,
  onResume,
}: {
  queue: ThreadQueue
  onSteer: (id: number) => void
  onRemove: (id: number) => void
  onResume: () => void
}) {
  if (queue.items.length === 0) return null

  return (
    <section
      aria-label="Queued messages"
      className="grid gap-1 rounded-t-2xl border border-b-0 bg-secondary px-3 pt-2 pb-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          {queue.items.length} queued
          {queue.paused ? " · paused" : " · sends when the reply finishes"}
        </p>
        {queue.paused ? (
          <Button variant="ghost" size="xs" onClick={onResume}>
            <Play aria-hidden="true" />
            Resume
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-1">
        {queue.items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-2 rounded-lg bg-background px-2 py-1.5"
          >
            <CornerDownRight
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate text-sm" title={item.text}>
              {item.text}
            </span>
            <Button
              variant="ghost"
              size="xs"
              title="Stop the current reply and send this now"
              onClick={() => onSteer(item.id)}
            >
              Steer
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Remove from queue"
              title="Remove from queue"
              onClick={() => onRemove(item.id)}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
