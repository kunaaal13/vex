import type { RunnerEngine, RunnerSummary } from "@vex/core/protocol/runner"

/** Labels for the CLI engines a computer can drive. */
const ENGINE_LABEL = {
  codex: "Codex",
  "claude-code": "Claude Code",
} satisfies Record<RunnerEngine, string>

/** One of the user's computers as the "Run on" list shows it. */
export interface RunnerChoice {
  id: string
  name: string
  online: boolean
  /** Too old to run turns until it is updated. */
  outdated: boolean
  /** The runner built into this desktop app. */
  here: boolean
  /** CLI engines set up on it, so the list can say what it can run. */
  engines: readonly RunnerEngine[]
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
    engines: runner.engines,
  }))

  return choices.toSorted((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name))
}

/** The words under a computer's name: where it is and whether it can run now. */
export function runnerNote(choice: RunnerChoice): string {
  const place = choice.here ? "This computer" : null

  if (choice.outdated) return [place, "needs an update"].filter(Boolean).join(" · ")

  return [place, choice.online ? "online" : "offline"].filter(Boolean).join(" · ")
}

/** The engines under a computer's name: what it can run, or that none is set up yet. */
export function runnerEngineNote(choice: RunnerChoice): string {
  if (choice.engines.length === 0) return "No engine set up yet"

  return `Runs ${choice.engines.map((engine) => ENGINE_LABEL[engine]).join(" and ")}`
}
