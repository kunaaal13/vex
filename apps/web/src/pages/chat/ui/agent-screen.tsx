import { cn } from "cn"
import { Globe, Maximize2, Minimize2, MonitorPlay } from "lucide-react"
import { useState } from "react"

import { useAgentScreen } from "@/shared/api/agent-screen"
import { Button } from "@/shared/ui/button"
import { ImageViewer } from "@/shared/ui/image-viewer"

/**
 * The Agent's screen: the bot's browser tab for this chat, live, while it is open. Floats over the
 * conversation; minimises to a pill. Double-click the screen to open the current frame full size.
 */
export function AgentScreen({
  userId,
  botId,
  threadId,
  busy,
}: {
  userId: string
  botId: number
  threadId: number
  busy: boolean
}) {
  const screen = useAgentScreen(userId, botId, threadId)
  const [minimised, setMinimised] = useState(false)
  const [viewing, setViewing] = useState(false)

  if (!screen?.frame) return null

  const src = `data:image/jpeg;base64,${screen.frame}`
  const host = hostOf(screen.url)

  if (minimised) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="absolute right-4 bottom-28 z-10 shadow-md"
        onClick={() => setMinimised(false)}
      >
        <MonitorPlay aria-hidden="true" />
        Agent&apos;s screen
        <Status busy={busy} />
      </Button>
    )
  }

  return (
    <section
      aria-label="Agent's screen"
      className="absolute right-4 bottom-28 z-10 grid w-[min(26rem,calc(100%-2rem))] gap-2 rounded-2xl border bg-background/95 p-2 shadow-lg backdrop-blur"
    >
      <button
        type="button"
        title="Double-click to enlarge"
        className="block cursor-zoom-in overflow-hidden rounded-lg border bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onDoubleClick={() => setViewing(true)}
        onClick={(event) => event.detail === 0 && setViewing(true)}
      >
        <img
          src={src}
          alt={`The bot's browser on ${host}`}
          className="aspect-[1280/900] w-full object-cover object-top"
        />
      </button>
      <div className="flex items-center gap-2 px-1">
        <span className="text-sm font-medium">Agent&apos;s screen</span>
        <Status busy={busy} />
        <span className="flex min-w-0 flex-1 items-center justify-end gap-1 text-xs text-muted-foreground">
          <Globe className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate" title={screen.url}>
            {host}
          </span>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Open full size"
          title="Open full size"
          onClick={() => setViewing(true)}
        >
          <Maximize2 aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Minimise"
          title="Minimise"
          onClick={() => setMinimised(true)}
        >
          <Minimize2 aria-hidden="true" />
        </Button>
      </div>
      <ImageViewer
        src={src}
        alt={`The bot's browser on ${host}`}
        open={viewing}
        onOpenChange={setViewing}
      />
    </section>
  )
}

function Status({ busy }: { busy: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
        busy
          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          : "bg-muted text-muted-foreground",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          busy ? "animate-pulse bg-emerald-500" : "bg-muted-foreground/60",
        )}
        aria-hidden="true"
      />
      {busy ? "Working" : "Idle"}
    </span>
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
