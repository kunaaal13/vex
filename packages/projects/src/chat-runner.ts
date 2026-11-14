import type { ChatRunner } from "@kriyabot/protocol/projects"

/**
 * Where one chat's CLI turns run: the chat's own choice, made before its first message, else the
 * bot's. Pure: the BotAgent stores the choice in `threads.runs_on` and applies it to the bot each
 * turn.
 */

/** `threads.runs_on` for the cloud. */
const CLOUD = "cloud"

/** What a runner's `threads.runs_on` value starts with, before the runner's id. */
const RUNNER_PREFIX = "runner:"

/** The `threads.runs_on` value for a chat's choice: NULL (the bot's), `cloud` or `runner:<id>`. */
export function runsOnColumn(runner: ChatRunner | null): string | null {
  if (!runner) return null

  if (runner.kind === "cloud") return CLOUD

  return `${RUNNER_PREFIX}${runner.runnerId}`
}

/** A chat's choice from its `threads.runs_on` value; null for NULL or a value it does not know. */
export function parseRunsOn(value: string | null): ChatRunner | null {
  if (value === null) return null

  if (value === CLOUD) return { kind: "cloud" }

  const runnerId = value.startsWith(RUNNER_PREFIX) ? value.slice(RUNNER_PREFIX.length) : ""

  return runnerId ? { kind: "runner", runnerId } : null
}

/** The runner a chat's turns run on (null: the cloud): its own choice, else the bot's runner. */
export function chatRunnerId(runner: ChatRunner | null, botRunnerId: string | null): string | null {
  if (!runner) return botRunnerId

  return runner.kind === "runner" ? runner.runnerId : null
}

/**
 * What a chat stores when the user picks where it runs (`target`: a runner id, null for the cloud):
 * nothing (null) when that is where the bot runs anyway, so the chat keeps following the bot.
 */
export function chatRunnerFor(
  target: string | null,
  botRunnerId: string | null,
): ChatRunner | null {
  if (target === botRunnerId) return null

  return target === null ? { kind: "cloud" } : { kind: "runner", runnerId: target }
}

/** The bot as one chat runs it: its `runnerId` replaced by the chat's choice when it made one. */
export function withChatRunner<T extends { runnerId: string | null }>(
  bot: T,
  runner: ChatRunner | null,
): T {
  return { ...bot, runnerId: chatRunnerId(runner, bot.runnerId) }
}
