/** Where the runner writes what it is doing: the terminal for the CLI, a log file for the app. */
export interface RunnerLog {
  info: (line: string) => void
  error: (line: string) => void
}

/** Writes to stdout and stderr. */
export const consoleLog: RunnerLog = {
  info: (line) => console.log(line),
  error: (line) => console.error(line),
}
