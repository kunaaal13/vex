import type { GreetingContext } from "@vex/core/protocol/hub-socket"

/** The part of the day a greeting names. */
export type DayPart = "morning" | "afternoon" | "evening"

/** Morning until noon, afternoon until 5 pm, evening otherwise (late night included). */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning"

  if (hour >= 12 && hour < 17) return "afternoon"

  return "evening"
}

/** The first word of a display name, or "" when there is none. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ""
}

/** Home's heading: "Good morning, Ada", or "Good morning" without a name. */
export function greeting(name: string, hour: number): string {
  const first = firstName(name)
  const part = dayPart(hour)

  return first ? `Good ${part}, ${first}` : `Good ${part}`
}

/** The local-time window used to choose a greeting. */
export type GreetingPeriod =
  | "late-night"
  | "early-morning"
  | "morning"
  | "afternoon"
  | "evening"
  | "night"

/** Split the day into windows that suit the greeting's wording. */
export function greetingPeriod(hour: number): GreetingPeriod {
  if (hour < 5) return "late-night"

  if (hour < 8) return "early-morning"

  if (hour < 12) return "morning"

  if (hour < 17) return "afternoon"

  if (hour < 21) return "evening"

  return "night"
}

const TIMED: Record<GreetingPeriod, readonly string[]> = {
  "late-night": [
    "Hello, night owl",
    "Still up, {name}?",
    "The quiet hours",
    "Hello from the other side of midnight",
    "A little midnight momentum",
    "One more thing?",
    "It's quiet in here",
    "A little room to think",
    "Hello, {name}. It's a late one",
  ],
  "early-morning": [
    "Early start, {name}?",
    "Good morning, early bird",
    "A quiet start",
    "Morning, {name}",
    "A fresh start",
    "First things first",
    "Before the day gets loud",
    "Hello, early hours",
    "A head start",
    "Morning. Let's ease into it",
  ],
  morning: [
    "Good morning, {name}",
    "Morning, {name}",
    "A fresh page",
    "Where shall we start?",
    "Let's make some headway",
    "Your morning, your pace",
    "Ready when you are",
    "Let's get into it",
    "Good to see you, {name}",
  ],
  afternoon: [
    "Good afternoon, {name}",
    "Afternoon, {name}",
    "How's it going?",
    "Let's keep things moving",
    "What's next?",
    "A little afternoon momentum",
    "Back to it?",
    "Pick up where you left off",
    "Ready for the next thing?",
    "Let's clear some space",
  ],
  evening: [
    "Good evening, {name}",
    "Evening, {name}",
    "Winding down or just getting started?",
    "What's on your mind tonight?",
    "A little evening momentum",
    "Let's wrap something up",
    "There's still room for one good idea",
    "Hello, evening",
    "Your evening, your pace",
    "Let's make this easy",
  ],
  night: [
    "Hello, night owl",
    "A quieter kind of focus",
    "One last thing?",
    "The evening is yours",
    "A little late-night clarity",
    "What's on your mind, {name}?",
    "The night is young. Or not",
    "A good time to think",
    "Let's keep it simple tonight",
    "Hello from the quiet hours",
  ],
}

const GENERAL = [
  "Hello, {name}",
  "Good to see you",
  "What's on your mind?",
  "Where shall we begin?",
  "Ready when you are",
  "Let's start here",
  "What can we make easier?",
  "What are we working on?",
  "A little less on your plate",
  "Let's figure it out",
  "One thing at a time",
  "Make yourself at home",
  "What would help today?",
]

const PLAYFUL = [
  "Shall we make a dent in that list?",
  "Your ideas called. They're ready",
  "A blank page with backup",
  "Let's turn 'someday' into something",
  "What's the plan, {name}?",
  "Let's untangle something",
  "Thoughts, meet somewhere to land",
  "Less juggling, more doing",
  "The tabs can wait",
  "Good ideas welcome",
  "Shall we?",
  "Bring the messy first draft",
]

const GENTLE = [
  "Hello, {name}",
  "Good to see you",
  "Ready when you are",
  "Let's start here",
  "What can we help with?",
  "One thing at a time",
  "Take your time",
  "Where shall we begin?",
  "What would help today?",
  "A little room to think",
  "Let's make this easier",
  "Here when you need us",
  "What would you like to work on?",
  "Let's take it from here",
]

const FOCUSED: Record<GreetingContext["focus"], readonly string[]> = {
  writing: [
    "A blank page with backup",
    "Bring the messy first draft",
    "Let's find the right words",
  ],
  planning: ["What's the plan, {name}?", "One thing at a time", "Let's make a little space"],
  research: ["What are we curious about?", "Let's find out", "A little room to explore"],
  other: [],
}

/** Pick a mostly time-specific line without repeating recent choices. */
export function chooseGreeting(
  period: GreetingPeriod,
  recent: readonly string[],
  context?: GreetingContext | null,
): string | undefined {
  let pool: readonly string[]

  if (context?.gentle) pool = GENTLE
  else if (context && FOCUSED[context.focus].length > 0 && Math.random() < 0.4)
    pool = FOCUSED[context.focus]
  else pool = Math.random() < 0.15 ? PLAYFUL : Math.random() < 0.75 ? TIMED[period] : GENERAL

  const available = pool.filter((line) => !recent.includes(line))
  const all = context?.gentle ? GENTLE : [...TIMED[period], ...GENERAL, ...PLAYFUL]
  const alternatives = all.filter((line) => !recent.includes(line))
  const choices = available.length > 0 ? available : alternatives

  return choices[Math.floor(Math.random() * choices.length)]
}

/** Fill a greeting's optional first name without leaving stray punctuation. */
export function formatGreeting(line: string, name: string): string {
  const first = firstName(name)

  return first ? line.replaceAll("{name}", first) : line.replaceAll(", {name}", "")
}

/**
 * One line that says what a bot is for: the first line of its role with markdown markers
 * (headings, list bullets, emphasis) taken off, or "" when the role is empty.
 */
export function roleLine(role: string): string {
  for (const line of role.split("\n")) {
    const text = line
      .replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, "")
      .replaceAll(/[*_`]/g, "")
      .trim()

    if (text) return text
  }

  return ""
}
