import { formatDuration } from "@vex/core/chat/turn-times"

import { Button } from "@/shared/ui/button"
import { History, X } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ComposerTray } from "./composer-tray"
import { formatTokens } from "./context-ring"

/**
 * Asked on send in a long chat left idle (`asksBeforeResuming`): the model's cache has expired, so
 * the next message re-reads the whole context. Resume sends as is, Compact first summarizes older
 * messages before the bot answers, Start fresh moves the draft to a new chat.
 */
export function ColdResumeStrip({
  contextTokens,
  idleMs,
  onResume,
  onCompact,
  onFresh,
  onDismiss,
}: {
  contextTokens: number
  idleMs: number
  onResume: () => void
  onCompact: () => void
  onFresh: () => void
  onDismiss: () => void
}) {
  return (
    <ComposerTray label="Resume this chat">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <History className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">Idle for {formatDuration(idleMs)}</span>
          <span className="text-muted-foreground">
            {" "}
            · sending re-reads all {formatTokens(contextTokens)} tokens of this chat
          </span>
        </p>
        <span className="flex items-center gap-1">
          <Button size="xs" onClick={onResume}>
            Resume
          </Button>
          <Button size="xs" variant="outline" onClick={onCompact}>
            Compact first
          </Button>
          <Button size="xs" variant="ghost" onClick={onFresh}>
            Start fresh
          </Button>
        </span>
        <IconTooltip label="Keep editing">
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground hover:text-foreground"
            aria-label="Keep editing"
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </IconTooltip>
      </div>
    </ComposerTray>
  )
}
