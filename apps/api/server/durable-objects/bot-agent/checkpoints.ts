import { parseBotAgentName } from "@kriyabot/auth/access"
import { hasOpenTurn, revertRefFrom } from "@kriyabot/chat/event-store"
import { engineById } from "@kriyabot/engines/catalog"
import { UNDO_REF } from "@kriyabot/engines/checkpoints"
import { RevertFilesInput } from "@kriyabot/protocol/bot-socket"
import type { CheckpointRef, RestoreResult } from "@kriyabot/protocol/engine-event"
import { RunnerEngine } from "@kriyabot/protocol/runner"
import { getAgentByName } from "agents"

import { socketError } from "./helpers"
import type { BotHost } from "./host"

/**
 * Rewinding a CLI bot's folder: back to a turn's before-capture, or undoing the last revert. The
 * folder lives where the bot's turns run (the user's runner or the cloud sandbox), picked as
 * `runCliTurn` picks it.
 */

/** Restores the bot's folder to `ref` where its turns run. Refused while any turn runs. */
async function restore(host: BotHost, ref: CheckpointRef): Promise<RestoreResult> {
  if (hasOpenTurn(host.storage) || host.state.running.size > 0) {
    throw socketError("busy", "Wait for the bot to finish its reply, then revert the files")
  }

  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const bot = await hub.getBot(owner.botId)
  const profile = bot ? engineById(bot.engineId) : undefined

  if (!bot || profile?.kind !== "cli") {
    throw socketError("not_found", "Only bots on Codex or Claude Code keep files to revert")
  }

  const runnerEngine = RunnerEngine.safeParse(profile.id)

  if (bot.runnerId && runnerEngine.success) {
    return host.env.RUNNER_HUB.getByName(owner.userId).restoreFiles({
      runnerId: bot.runnerId,
      folder: `bot-${owner.botId}`,
      ref,
    })
  }

  return host.env.SANDBOX.getByName(owner.userId).restoreFiles({ botId: owner.botId, ref })
}

/**
 * "Revert files": puts the bot's folder back to before the first turn from `fromTurnId` on that
 * changed files. The folder as it was is kept, so `undoRevertFiles` puts it back.
 */
export async function revertFiles(host: BotHost, input: RevertFilesInput): Promise<RestoreResult> {
  const { threadId, fromTurnId } = RevertFilesInput.parse(input)
  const ref = revertRefFrom(host.storage, threadId, fromTurnId)

  if (!ref) throw socketError("not_found", "No later turn changed files that can be reverted")

  return restore(host, ref)
}

/** Undoes the last revert: the folder goes back to how it was just before it. */
export async function undoRevertFiles(host: BotHost): Promise<RestoreResult> {
  return restore(host, UNDO_REF)
}
