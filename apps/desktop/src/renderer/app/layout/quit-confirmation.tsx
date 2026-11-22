import type { DesktopQuitAnswer, DesktopQuitTurn } from "@vex/core/protocol/desktop"
import { useRef } from "react"

import { useDesktopQuit } from "@/shared/hooks/use-desktop-quit"
import { useDesktopQuitPreference } from "@/shared/hooks/use-desktop-quit-preference"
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
import { Elapsed, PixelLoader } from "@/shared/ui/working-status"

/** How many of the running turns the question lists before it counts the rest. */
const LISTED_TURNS = 4

/** The quit shortcut as this computer writes it: ⌘Q on a Mac, Ctrl+Q elsewhere. */
function quitKey(): { keys: string; shortcuts: string } {
  if (desktopBridge()?.platform === "darwin") return { keys: "⌘Q", shortcuts: "Meta+Q" }

  return { keys: "Ctrl+Q", shortcuts: "Control+Q" }
}

/** The question, with what it would interrupt when turns are running. */
function quitTitle(count: number): string {
  if (count === 0) return "Quit Vex? This computer disconnects"

  if (count === 1) return "Quit Vex? A turn is running"

  return `Quit Vex? ${count} turns are running`
}

/** What quitting costs, said once and briefly. */
function quitDescription(count: number): string {
  if (count === 0) {
    return "No turns are running here. Threads lose access to this computer’s folders until you reopen Vex."
  }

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

  return (
    <QuitQuestion
      id={state.request.id}
      count={state.request.count}
      turns={state.request.turns}
      quitting={state.phase === "quitting"}
      answer={answer}
    />
  )
}

/** One quit question: what it would interrupt, and the two answers. */
function QuitQuestion({
  id,
  count,
  turns,
  quitting,
  answer,
}: {
  id: string
  count: number
  turns: DesktopQuitTurn[]
  quitting: boolean
  answer: (answer: DesktopQuitAnswer) => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const quit = quitKey()

  const working = count > 0

  /** Answers once; a question already being acted on ignores later answers. */
  function settle(quitTheApp: boolean): void {
    if (quitting) return

    answer({ id, quit: quitTheApp })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && settle(false)}>
      {/* Focus the static title to announce the question without ringing the entire popup.
          Return still confirms from that starting point; focused controls keep their own Return. */}
      <DialogContent
        className="gap-4 overscroll-contain rounded-xl shadow-none sm:max-w-sm"
        initialFocus={title}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return

          if (event.target !== title.current && event.target !== event.currentTarget) return

          event.preventDefault()
          settle(true)
        }}
      >
        <DialogHeader>
          <VexMark size={28} className="mb-2" />
          <DialogTitle ref={title} tabIndex={-1} className="text-xl tracking-normal outline-none">
            {quitTitle(count)}
          </DialogTitle>
          <DialogDescription>{quitDescription(count)}</DialogDescription>
        </DialogHeader>
        {working ? (
          <ul className="grid gap-3">
            {turns.slice(0, LISTED_TURNS).map((turn) => (
              <li key={turn.id} className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="truncate text-md text-foreground">
                    {turn.text || "A turn with no message"}
                  </p>
                  <Elapsed since={turn.startedAt} />
                </div>
                <PixelLoader className="mt-1.5" />
              </li>
            ))}
            {count > LISTED_TURNS ? (
              <li className="text-xs text-muted-foreground">and {count - LISTED_TURNS} more</li>
            ) : null}
          </ul>
        ) : (
          <QuietQuitToggle disabled={quitting} />
        )}
        <output className="sr-only">{quitting ? "Quitting" : ""}</output>
        <DialogFooter>
          {working ? (
            <>
              <Button
                variant="ghost"
                disabled={quitting}
                aria-keyshortcuts={quit.shortcuts}
                onClick={() => settle(true)}
              >
                {quitting ? "Quitting…" : "Quit Anyway"}
                <ShortcutKbd keys={quit.keys} aria-hidden="true" />
              </Button>
              <Button disabled={quitting} aria-keyshortcuts="Escape" onClick={() => settle(false)}>
                Keep Running
                <ShortcutKbd
                  keys="Esc"
                  aria-hidden="true"
                  className="bg-primary-foreground/15 text-primary-foreground"
                />
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                disabled={quitting}
                aria-keyshortcuts="Escape"
                onClick={() => settle(false)}
              >
                Cancel
                <ShortcutKbd keys="Esc" aria-hidden="true" className="bg-secondary" />
              </Button>
              <Button
                variant="destructive"
                disabled={quitting}
                aria-keyshortcuts={quit.shortcuts}
                onClick={() => settle(true)}
              >
                {quitting ? "Quitting…" : "Quit"}
                <ShortcutKbd
                  keys={quit.keys}
                  aria-hidden="true"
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

/** The idle question's way to stop asking: quitting stays instant while nothing is running. */
function QuietQuitToggle({ disabled }: { disabled: boolean }) {
  const preference = useDesktopQuitPreference()

  return (
    <div className="mt-1 flex items-center justify-between gap-4 text-md text-muted-foreground">
      <span aria-hidden="true">Quit without asking while no bot is running</span>
      <Switch
        aria-label="Quit without asking while no bot is running"
        checked={!preference.asks}
        disabled={disabled}
        onCheckedChange={(quiet) => preference.setAsks(!quiet)}
      />
    </div>
  )
}
