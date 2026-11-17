import { z } from "zod"

import { CliCommand } from "./events"

/**
 * The slash commands the bot's CLI engine offered at its last session (`engine` is its name, as
 * "Claude Code"), for the composer's `/` menu. Empty for API engines and before a CLI's first turn.
 */
export const CliCommands = z.object({
  engineId: z.string(),
  engine: z.string(),
  commands: z.array(CliCommand),
})

export type CliCommands = z.infer<typeof CliCommands>
