import { parseBotAgentName } from "@vex/core/auth/access"
import { RevertFilesInput, UndoRevertFilesInput } from "@vex/core/chat/schema"
import { engineById } from "@vex/core/engines/catalog"
import { checkpointWireRef, type CheckpointRef, type RestoreResult } from "@vex/core/engines/events"
import type { RunnerRestoreInput } from "@vex/core/protocol/runner"
import { socketError } from "@vex/core/protocol/socket-error"
import { errorMessage } from "@vex/core/utils/errors"
import { isUndefined } from "@vex/core/utils/guards"
import { UNDO_REF } from "@vex/engines/checkpoints"
import { revertRefFrom } from "@vex/server/chat/history-store"
import { hasOpenTurn } from "@vex/server/chat/thread-store"
import { getAgentByName } from "agents"

import type { BotHost } from "../host"
import { chatBot, chatWorkFolder, runnerOf } from "./projects"

/**
 * Rewinding a CLI bot's folder: back to a turn's before-capture, or undoing the last revert. The
 * folder lives where the chat's turns run (the user's runner or the cloud sandbox), picked as
 * `runCliTurn` picks it: a project chat's is its project folder on the runner.
 */

/** Restores the chat's folder to `ref` where its turns run. Refused while any turn runs. */
async function restore(
  host: BotHost,
  ref: CheckpointRef,
  threadId: number | undefined,
): Promise<RestoreResult> {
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

  // A chat runs on the runner it picked, which may not be the bot's own.
  const ran = isUndefined(threadId) ? bot : chatBot(host, threadId, bot)
  const runnerId = runnerOf(ran)

  const place = isUndefined(threadId)
    ? ({ kind: "bot" } as const)
    : await chatWorkFolder(host, owner.userId, threadId, ran)

  if (place.kind === "refused") throw socketError("not_found", place.message)

  if (runnerId) {
    const input: RunnerRestoreInput = {
      runnerId,
      folder: `bot-${owner.botId}`,
      ref: checkpointWireRef(ref),
    }

    if (place.kind === "project") input.project = place.project

    try {
      return await host.env.RUNNER_HUB.getByName(owner.userId).restoreFiles(input)
    } catch (cause) {
      if (
        ref.startsWith("refs/vex/") &&
        errorMessage(cause, "") === "That checkpoint is no longer kept"
      ) {
        throw new Error(
          "That checkpoint could not be found. If your runner is out of date, update and restart it, then try again.",
          { cause },
        )
      }

      throw cause
    }
  }

  return host.env.SANDBOX.getByName(owner.userId).restoreFiles({ botId: owner.botId, ref })
}

/**
 * "Revert files": puts the chat's folder back to before the first turn from `fromTurnId` on that
 * changed files. The folder as it was is kept, so `undoRevertFiles` puts it back.
 */
export async function revertFiles(host: BotHost, input: RevertFilesInput): Promise<RestoreResult> {
  const { threadId, fromTurnId } = RevertFilesInput.parse(input)
  const ref = revertRefFrom(host.storage, threadId, fromTurnId)

  if (!ref) throw socketError("not_found", "No later turn changed files that can be reverted")

  return restore(host, ref, threadId)
}

/** Undoes the last revert: the folder goes back to how it was just before it. */
export async function undoRevertFiles(
  host: BotHost,
  input: UndoRevertFilesInput,
): Promise<RestoreResult> {
  const { threadId } = UndoRevertFilesInput.parse(input)

  return restore(host, UNDO_REF, threadId)
}
