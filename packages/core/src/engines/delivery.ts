/**
 * Crash reconciliation for CLI turns. Every CLI turn carries a delivery id (the bot, the turn and
 * the message's client id). The executor that runs it (the Sandbox, a runner) records the id just
 * before the prompt goes to the CLI. When the same delivery comes back after a restart, the prompt
 * may already have run: the CLI session's own history (its `session/load` replay) decides, and a
 * delivery it cannot account for fails instead of running twice. Pure.
 */

/** Where an executor records which deliveries' prompts it has sent to a CLI. */
export interface DeliveryLog {
  /** Whether this delivery's prompt was sent to a CLI before. */
  prompted(deliveryId: string): Promise<boolean>
  /** Records that this delivery's prompt is about to be sent. */
  markPrompted(deliveryId: string): Promise<void>
}

/** How many deliveries a log remembers; older ones are long finished. */
export const DELIVERIES_KEPT = 200

/** How many of the session's latest prompts are searched for the delivery's text. */
const PROMPTS_CHECKED = 3

/** The failure when the session shows the prompt already ran: running it again would repeat work. */
export const ALREADY_RAN =
  "This message had already reached the CLI when a restart cut the reply off, so it was not run again. Ask the bot where it got to."

/** The failure when nothing can tell whether the prompt ran: safer not to run it twice. */
export const UNSURE_RAN =
  "A restart cut this reply off, and Vex could not tell whether the CLI had already started on it, so it was not run again. Send the message again to run it."

/** The delivery id of one CLI turn: unique per user, since turn ids repeat across bots. */
export function deliveryIdOf(botId: number, turnId: number, clientId: string | null): string {
  return `${botId}:${turnId}:${clientId ?? ""}`
}

/** `ids` with `id` added last (moved there if present), the oldest dropped past `max`. */
export function rememberDelivery(
  ids: readonly string[],
  id: string,
  max = DELIVERIES_KEPT,
): string[] {
  const kept = ids.filter((existing) => existing !== id)

  kept.push(id)

  return kept.slice(-max)
}

/** The user prompts a `session/load` replay sends, as `user_message_chunk` text runs. */
export class ReplayedPrompts {
  readonly #prompts: string[] = []
  #inPrompt = false

  /** Takes one replayed update: a user chunk extends the current prompt, anything else ends it. */
  add(kind: string, text: string | null): void {
    if (kind !== "user_message_chunk") {
      this.#inPrompt = false

      return
    }

    if (!this.#inPrompt) this.#prompts.push("")

    this.#inPrompt = true

    const last = this.#prompts.length - 1

    this.#prompts[last] = `${this.#prompts[last] ?? ""}${text ?? ""}`
  }

  /** The prompts so far, oldest first. */
  texts(): string[] {
    return [...this.#prompts]
  }
}

/** Text with runs of whitespace as one space, for comparing a prompt with what the CLI kept. */
function normalized(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim()
}

/**
 * Whether one of the session's latest prompts carries `text`: the prompt reached the CLI. A new
 * session's first prompt has the persona and transcript before it, so containment counts.
 */
export function promptInHistory(prompts: readonly string[], text: string): boolean {
  const wanted = normalized(text)

  if (wanted === "") return false

  return prompts.slice(-PROMPTS_CHECKED).some((prompt) => normalized(prompt).includes(wanted))
}

/**
 * Names a CLI turn where it runs (the user's Sandbox or RunnerHub, shared by all their bots), for
 * Stop and Steer: turn ids repeat across bots, so the bot's id comes first.
 */
export function cliTurnKey(botId: number, turnId: number): string {
  return `${botId}:${turnId}`
}
