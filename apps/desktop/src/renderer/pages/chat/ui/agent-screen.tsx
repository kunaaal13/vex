import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { useState } from "react"

import { Button } from "@/shared/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog"
import { ExternalLink, Maximize2, X } from "@/shared/ui/icons"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { IconTooltip } from "@/shared/ui/tooltip"
import { touchTargetClassName } from "@/shared/ui/touch-target"

import { useAgentScreen } from "../api/agent-screen"

/** Whether a tool call is one of the browser tools (also under a CLI's `server__tool` names). */
export const isBrowserCall = (name: string) => /(^|__)browser_/.test(name)

/** The round buttons that float over the screen on hover (always shown under a finger). */
const OVERLAY_BUTTON = cn(
  "grid size-7 cursor-pointer place-items-center rounded-lg border border-white/10 bg-black/55 text-white/85 backdrop-blur-md transition-colors hover:bg-black/75 hover:text-white focus-visible:focus-ring",
  touchTargetClassName,
)

/** The full-size viewer's header buttons, on the device frame's dark bar. */
const FRAME_BUTTON = cn(
  "grid size-8 cursor-pointer place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:focus-ring",
  touchTargetClassName,
)

/**
 * The Agent's screen, inline in the conversation: the bot's browser tab for this chat, live, in a
 * device frame. Double-click it (or press expand) to open the current frame full size.
 */
export function AgentScreen({
  botId,
  threadId,
  busy,
}: {
  botId: number
  threadId: number
  busy: boolean
}) {
  const query = useAgentScreen(botId, threadId)

  const [viewing, setViewing] = useState(false)

  const screen = query.data

  if (query.isError) {
    return (
      <div
        role="alert"
        className="ml-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-destructive"
      >
        <p>{errorMessage(query.error, "Could not load the browser screen.")}</p>
        <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  if (!screen?.frame) return null

  const src = `data:image/jpeg;base64,${screen.frame}`
  const host = hostOf(screen.url)
  const alt = `The bot's browser on ${host}`

  return (
    <section aria-label="Agent's screen" className="ml-10 max-w-sm">
      <div className="group/screen relative overflow-hidden rounded-xl border border-border bg-[#0d0d0d]">
        <div className="flex h-6 items-center gap-2 border-b border-white/8 bg-[#1c1c1e] px-2">
          <span className="flex gap-1" aria-hidden="true">
            <span className="size-1.5 rounded-full bg-[#ff5f57]" />
            <span className="size-1.5 rounded-full bg-[#febc2e]" />
            <span className="size-1.5 rounded-full bg-[#28c840]" />
          </span>
          <span
            className="flex min-w-0 flex-1 items-center justify-center gap-1 text-2xs text-white/60"
            title={screen.url}
          >
            <SiteFavicon url={screen.url} className="size-2.5 shrink-0" />
            <span className="truncate">{host}</span>
          </span>
          <span className="w-6" aria-hidden="true" />
        </div>
        <button
          type="button"
          title="Double-click to watch it larger"
          className="relative block w-full cursor-zoom-in focus-visible:focus-ring-inset"
          onDoubleClick={() => setViewing(true)}
          onClick={(event) => event.detail === 0 && setViewing(true)}
        >
          <img src={src} alt={alt} className="aspect-[1280/800] w-full object-cover object-top" />
          {busy ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-[screen-sweep_2.4s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-white/6 to-transparent bg-[length:100%_40%] bg-no-repeat motion-reduce:hidden"
            />
          ) : null}
        </button>
        <div className="absolute top-8 right-2 flex gap-1 opacity-0 transition-opacity group-focus-within/screen:opacity-100 group-hover/screen:opacity-100 pointer-coarse:opacity-100">
          <IconTooltip label={`Open ${host} in a new tab`}>
            <a
              href={screen.url}
              target="_blank"
              rel="noopener noreferrer"
              className={OVERLAY_BUTTON}
              aria-label={`Open ${host} in a new tab`}
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </IconTooltip>
          <IconTooltip label="Watch larger">
            <button
              type="button"
              className={OVERLAY_BUTTON}
              aria-label="Watch larger"
              onClick={() => setViewing(true)}
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
            </button>
          </IconTooltip>
        </div>
      </div>
      <ScreenWindow
        url={screen.url}
        host={host}
        src={src}
        alt={alt}
        busy={busy}
        open={viewing}
        onOpenChange={setViewing}
      />
    </section>
  )
}

/**
 * The Agent's screen, large: a centred window with the same browser chrome (status, address,
 * open the page, close) showing the live tab, updating as frames arrive.
 */
function ScreenWindow({
  url,
  host,
  src,
  alt,
  busy,
  open,
  onOpenChange,
}: {
  url: string
  host: string
  src: string
  alt: string
  busy: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[min(72rem,calc(100vw-2rem))] max-w-none gap-0 overflow-hidden rounded-2xl border-border p-0 sm:max-w-none"
      >
        <div className="flex h-11 items-center gap-3 border-b border-white/8 bg-[#1c1c1e] px-3.5">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </span>
          <DialogTitle className="sr-only">Agent&apos;s screen</DialogTitle>
          <span
            className="mx-auto flex h-7 max-w-[60%] min-w-0 items-center gap-2 rounded-lg bg-white/8 px-3 text-xs text-white/75"
            title={url}
          >
            <SiteFavicon url={url} className="size-3.5 shrink-0" />
            <span className="truncate">{url}</span>
          </span>
          <IconTooltip label={`Open ${host} in a new tab`} side="bottom">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${host} in a new tab`}
              className={FRAME_BUTTON}
            >
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </IconTooltip>
          <IconTooltip label="Close" description="Esc" side="bottom">
            <button type="button" onClick={() => onOpenChange(false)} className={FRAME_BUTTON}>
              <X className="size-4" aria-hidden="true" />
            </button>
          </IconTooltip>
        </div>
        <div className="relative bg-[#0d0d0d]">
          <img
            src={src}
            alt={alt}
            className="mx-auto block max-h-[calc(100svh-8rem)] w-full object-contain"
          />
          {busy ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-[screen-sweep_2.4s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-white/5 to-transparent bg-[length:100%_40%] bg-no-repeat motion-reduce:hidden"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
