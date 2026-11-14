/**
 * Where a bot may run. By default a bot runs anywhere: its `runnerId` is only where new chats
 * start. A bot marked `runsOnly` runs at its `runnerId` alone (the cloud when null), so its chats
 * cannot move elsewhere and it cannot join projects on other computers. Pure: the BotAgent and the
 * UserHub refuse with these words, and the app disables what they would refuse.
 */

/** A bot as the place rules see it: its name, where it runs (null: the cloud), and whether only there. */
export interface PlacedBot {
  name: string
  runnerId: string | null
  runsOnly: boolean
}

/** Whether a bot may run a chat at `target` (a runner id, null for the cloud). */
export function botRunsAt(bot: Pick<PlacedBot, "runnerId" | "runsOnly">, target: string | null) {
  return !bot.runsOnly || bot.runnerId === target
}

/**
 * The few words that say where a runs-only bot runs, for a badge or a disabled row: "Only runs in
 * the cloud", or "Only runs on <computer>" (`runnerName` null: the computer was removed).
 */
export function onlyRunsLabel(runnerId: string | null, runnerName: string | null): string {
  if (runnerId === null) return "Only runs in the cloud"

  return `Only runs on ${runnerName ?? "a removed computer"}`
}

/**
 * Why a bot cannot run a chat at `target`, or null when it can. `runnerName` names the bot's own
 * computer in the words (null: unknown or removed).
 */
export function placeRefusal(
  bot: PlacedBot,
  target: string | null,
  runnerName: string | null,
): string | null {
  if (botRunsAt(bot, target)) return null

  const where = bot.runnerId === null ? "in the cloud" : `on ${runnerName ?? "its own computer"}`

  return `${bot.name} only runs ${where}. Turn off "Only run here" in its settings to run it elsewhere.`
}
