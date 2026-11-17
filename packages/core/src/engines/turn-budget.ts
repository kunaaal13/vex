/**
 * A time budget for a turn the user is watching: past a minute of silence the model is asked for a
 * one-line update, past three minutes to wrap up, past five its tools are off for the step so it
 * answers. Pure: the API engine asks before every step.
 */

/** Working this long without a word to the user, the model is asked for a short update. */
export const UPDATE_AFTER_MS = 60_000

/** Past this, the model is told to stop exploring and report what it has. */
export const WRAP_UP_AFTER_MS = 3 * 60_000

/** Past this, tools are off for the step: the model has to answer. */
export const STOP_AFTER_MS = 5 * 60_000

/** What the next step gets: a note appended to the instructions, and whether tools stay on. */
export interface BudgetStep {
  note: string
  toolsOff: boolean
}

/**
 * The budget for the next step of a turn that started at `startedAt` and last wrote text to the
 * user at `lastTextAt` (null: not yet), or null when nothing needs saying.
 */
export function turnBudget(
  now: number,
  startedAt: number,
  lastTextAt: number | null,
): BudgetStep | null {
  const elapsed = now - startedAt

  if (elapsed >= STOP_AFTER_MS) {
    return {
      note: "[Time] This turn has run five minutes. Tools are off: answer now with what you found, and say what is left undone.",
      toolsOff: true,
    }
  }

  if (elapsed >= WRAP_UP_AFTER_MS) {
    return {
      note: "[Time] This turn has run three minutes. Stop exploring; finish the step you are on and report what you have.",
      toolsOff: false,
    }
  }

  if (now - (lastTextAt ?? startedAt) >= UPDATE_AFTER_MS) {
    return {
      note: "[Time] You have worked a minute without telling the user anything. Write one short line on what you are doing now, then carry on.",
      toolsOff: false,
    }
  }

  return null
}
