import { ArrowUpRight, CalendarClock, Globe, Mail } from "@/shared/ui/icons"

import "./home-suggestions.css"

/** First-use ideas and the full request each one puts in Vector's draft. */
const SUGGESTIONS = [
  {
    label: "Daily Linear summary",
    prompt: "Summarize my Linear issues every morning",
    icon: CalendarClock,
  },
  { label: "Watch a website", prompt: "Watch a website and tell me when it changes", icon: Globe },
  { label: "Draft email replies", prompt: "Draft replies to my emails", icon: Mail },
]

/**
 * Ideas for a first chat: picking one fills the draft without sending it.
 *
 * A full-width panel of tiles rather than a floating list, so it carries the same weight as the
 * composer above it and fills the column instead of trailing off.
 */
export function HomeSuggestions({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="home-suggestions relative w-full">
      <div className="home-suggestions-panel relative grid gap-2 rounded-xl border border-border-light p-2">
        <p className="px-1.5 pt-0.5 text-2xs font-medium tracking-[0.08em] text-text-tertiary uppercase">
          Examples
        </p>
        <ul aria-label="Example ideas" className="grid gap-1 sm:grid-cols-3">
          {SUGGESTIONS.map(({ label, prompt, icon: Icon }) => (
            <li key={label} className="min-w-0">
              <button
                type="button"
                onClick={() => onPick(prompt)}
                className="group flex h-full w-full flex-col items-start gap-2 rounded-lg p-2.5 text-left transition-colors duration-150 ease-out hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-hover-strong"
              >
                <span className="flex w-full items-center gap-2">
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground/5 text-text-secondary transition-colors duration-150 ease-out group-hover:text-foreground">
                    <Icon aria-hidden="true" className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-md font-medium text-text-secondary transition-colors duration-150 ease-out group-hover:text-foreground">
                    {label}
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-text-tertiary opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                </span>
                {/* The request the tile drafts. The label above names the tile. */}
                <span
                  aria-hidden="true"
                  className="line-clamp-2 text-xs leading-relaxed text-text-tertiary"
                >
                  {prompt}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
