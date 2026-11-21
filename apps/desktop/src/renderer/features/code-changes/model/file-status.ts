import type { ChangedFile } from "@vex/core/engines/events"

/** How one git status reads: a letter, its colour, and the word a screen reader hears. */
export interface FileStatusLook {
  letter: string
  tone: string
  label: string
}

/** A changed file's status as a letter and a word, so it never rests on colour alone. */
export const FILE_STATUS = {
  added: { letter: "A", tone: "text-success", label: "Added" },
  modified: { letter: "M", tone: "text-warning-text", label: "Modified" },
  deleted: { letter: "D", tone: "text-destructive", label: "Deleted" },
  renamed: { letter: "R", tone: "text-info", label: "Renamed" },
} satisfies Record<ChangedFile["status"], FileStatusLook>
