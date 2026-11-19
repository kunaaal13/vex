import { formatDuration } from "@vex/core/chat/turn-times"
import type { DesktopQuitTurn } from "@vex/core/protocol/desktop"
import { useRef } from "react"

import { useDesktopQuit } from "@/shared/hooks/use-desktop-quit"
import { useDesktopQuitPreference } from "@/shared/hooks/use-desktop-quit-preference"
import { useNow } from "@/shared/hooks/use-now"
import { desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { ShortcutKbd } from "@/shared/ui/kbd"
import { Switch } from "@/shared/ui/switch"
import { VexMark } from "@/shared/ui/vex-lockup"
import { PixelLoader } from "@/shared/ui/working-status"

/** How many of the running turns the question lists before it counts the rest. */
const LISTED_TURNS = 4

/** The quit shortcut as this computer writes it: ⌘Q on a Mac, Ctrl+Q elsewhere. */
function quitKey(): string {
  return desktopBridge()?.platform === "darwin" ? "⌘Q" : "Ctrl+Q"
}

/** The question, with what it would interrupt when turns are running. */
function quitTitle(count: number): string {
  if (count === 0) return "Quit Vex?"

  if (count === 1) return "Quit Vex? A turn is running"

  return `Quit Vex? ${count} turns are running`
}

/** What quitting costs, said once and briefly. */
function quitDescription(count: number): string {
  if (count === 0) return "Bots stop running until you open Vex again."

  if (count === 1) return "Quitting interrupts it mid-turn."

  return "Quitting interrupts them mid-turn."
}

/**
 * The app's quit question, in its own window: asking here keeps quitting fast and puts the answer
 * where the person already is, instead of a native alert. It names what quitting would interrupt,
 * and keeps the app running unless the person says otherwise. Nothing shows in a browser.
 */
export function QuitConfirmation() {
  const { state, answer } = useDesktopQuit()

  if (state.phase === "idle") return null

  return <QuitQuestion turns={state.turns} quitting={state.phase === "quitting"} answer={answer} />
}

/** One quit question: what it would interrupt, and the two answers. */
function QuitQuestion({
  turns,
  quitting,
  answer,
}: {
  turns: DesktopQuitTurn[]
  quitting: boolean
  answer: (answer: { quit: boolean }) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const now = useNow(1000)
  const askPreference = useDesktopQuitPreference()

  const working = turns.length > 0

  /** Answers once; a question already being acted on ignores later answers. */
  function settle(quit: boolean): void {
    if (quitting) return

    answer({ quit })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && settle(false)}>
      {/* Return answers Quit, as a native alert's default button would, whatever holds the focus. */}
      <DialogContent
        ref={popup}
        className="gap-4 sm:max-w-sm"
        initialFocus={popup}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return

          event.preventDefault()
          settle(true)
        }}
      >
        <DialogHeader>
          <span
            aria-hidden="true"
            className="mb-2 grid size-9 place-items-center rounded-lg bg-secondary text-muted-foreground"
          >
            <VexMark size={24} />
          </span>
          <DialogTitle>{quitTitle(turns.length)}</DialogTitle>
          <DialogDescription>{quitDescription(turns.length)}</DialogDescription>
        </DialogHeader>
        {working ? (
          <ul className="grid gap-3">
            {turns.slice(0, LISTED_TURNS).map((turn) => (
              <li
                key={`${turn.startedAt}-${turn.text}`}
                className="flex items-start justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="truncate text-md text-foreground">
                    {turn.text || "A turn with no message"}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatDuration(now - turn.startedAt)}
                  </p>
                </div>
                <PixelLoader className="mt-1.5" />
              </li>
            ))}
            {turns.length > LISTED_TURNS ? (
              <li className="text-xs text-muted-foreground">
                and {turns.length - LISTED_TURNS} more
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="mt-1 flex items-center justify-between gap-4 text-sm text-muted-foreground">
            <span aria-hidden="true">Quit without asking while no bot is running</span>
            <Switch
              aria-label="Quit without asking while no bot is running"
              checked={!askPreference.asks}
              disabled={quitting}
              onCheckedChange={(quiet) => askPreference.setAsks(!quiet)}
            />
          </div>
        )}
        <DialogFooter>
          {working ? (
            <>
              <Button
                variant="ghost"
                disabled={quitting}
                aria-keyshortcuts="Meta+Q Control+Q"
                onClick={() => settle(true)}
              >
                {quitting ? "Quitting…" : "Quit Anyway"}
                <ShortcutKbd keys={quitKey()} />
              </Button>
              <Button disabled={quitting} onClick={() => settle(false)}>
                Keep Running
                <ShortcutKbd keys="Esc" label="Escape" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={quitting} onClick={() => settle(false)}>
                Cancel
                <ShortcutKbd keys="Esc" label="Escape" />
              </Button>
              <Button variant="destructive" disabled={quitting} onClick={() => settle(true)}>
                {quitting ? "Quitting…" : "Quit"}
                <ShortcutKbd
                  keys={quitKey()}
                  className="bg-destructive-foreground/20 text-destructive-foreground"
                />
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
