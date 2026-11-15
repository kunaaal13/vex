import { CalendarClock, Globe, Mail } from "@/shared/ui/icons"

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

/** Ideas for a first chat: picking one fills the draft without sending it. */
export function HomeSuggestions({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="mx-auto grid w-fit max-w-full gap-1">
      <p className="px-2 text-center text-xs text-muted-foreground">Examples</p>
      <ul aria-label="Example ideas" className="grid gap-1">
        {SUGGESTIONS.map(({ label, prompt, icon: Icon }) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => onPick(prompt)}
              className="flex min-h-11 w-full items-center gap-4 rounded-lg px-2 text-left text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span>{label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
