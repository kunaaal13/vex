import { cn } from "cn"
import { Globe, Maximize2 } from "lucide-react"
import { useState } from "react"

import { useAgentScreen } from "@/shared/api/agent-screen"
import { Button } from "@/shared/ui/button"
import { ImageViewer } from "@/shared/ui/image-viewer"

/** Whether a tool call is one of the browser tools (also under a CLI's `server__tool` names). */
export const isBrowserCall = (name: string) => /(^|__)browser_/.test(name)

/**
 * The Agent's screen, inline in the conversation: the bot's browser tab for this chat, live, while
 * it is open. Double-click it (or press expand) to open the current frame full size.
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
  const [viewing, setViewing] = useState(false)

  if (!screen?.frame) return null

  const src = `data:image/jpeg;base64,${screen.frame}`
  const host = hostOf(screen.url)
  const alt = `The bot's browser on ${host}`

  return (
    <section
      aria-label="Agent's screen"
      className="ml-10 grid max-w-2xl gap-3 rounded-2xl border p-3"
    >
      <button
        type="button"
        title="Double-click to enlarge"
        className="block cursor-zoom-in overflow-hidden rounded-xl border bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onDoubleClick={() => setViewing(true)}
        onClick={(event) => event.detail === 0 && setViewing(true)}
      >
        <img src={src} alt={alt} className="aspect-[1280/900] w-full object-cover object-top" />
      </button>
      <div className="flex items-center gap-3 px-1">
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
      </div>
      <ImageViewer src={src} alt={alt} open={viewing} onOpenChange={setViewing} />
    </section>
  )
}

function Status({ busy }: { busy: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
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
