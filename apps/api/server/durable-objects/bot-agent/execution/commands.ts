import type { CliCommands } from "@vex/core/engines/commands-schema"
import type { CliCommand } from "@vex/core/engines/events"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"

import { CLI_COMMANDS_KEY } from "../constants"
import type { BotHost } from "../host"

/** The CLI's own slash commands, kept per bot for the composer's `/` menu. */

/** The commands the bot's CLI offered at its last session, or null before any. */
export async function cliCommandsOf(host: BotHost): Promise<CliCommands | null> {
  return (await host.storage.get<CliCommands>(CLI_COMMANDS_KEY)) ?? null
}

/**
 * Keeps the CLI's latest command list and tells every open tab. An unchanged list (each new
 * session sends it again) writes and sends nothing.
 */
export async function saveCliCommands(
  host: BotHost,
  engine: { id: string; label: string },
  commands: readonly CliCommand[],
): Promise<void> {
  const next: CliCommands = { engineId: engine.id, engine: engine.label, commands: [...commands] }
  const stored = await cliCommandsOf(host)

  if (JSON.stringify(stored) === JSON.stringify(next)) return

  await host.storage.put(CLI_COMMANDS_KEY, next)

  const message: ServerMessage = { type: "commands", ...next }

  host.broadcast(JSON.stringify(message))
}
