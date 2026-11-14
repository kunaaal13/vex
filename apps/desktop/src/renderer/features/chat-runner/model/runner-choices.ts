import type { RunnerSummary } from "@kriyabot/protocol/runner"

/** One of the user's computers as the "Run on" list shows it. */
export interface RunnerChoice {
  id: string
  name: string
  online: boolean
  /** Too old to run turns until it is updated. */
  outdated: boolean
  /** The runner built into this desktop app. */
  here: boolean
}

/** The user's computers for the "Run on" list: this computer first, then the others by name. */
export function runnerChoices(
  runners: readonly RunnerSummary[],
  thisComputer: string | null,
): RunnerChoice[] {
  const choices = runners.map((runner) => ({
    id: runner.id,
    name: runner.name,
    online: runner.online,
    outdated: runner.outdated,
    here: runner.id === thisComputer,
  }))

  return choices.toSorted((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name))
}

/** The words under a computer's name: where it is and whether it can run now. */
export function runnerNote(choice: RunnerChoice): string {
  const place = choice.here ? "This computer" : null

  if (choice.outdated) return [place, "needs an update"].filter(Boolean).join(" · ")

  return [place, choice.online ? "online" : "offline"].filter(Boolean).join(" · ")
}
