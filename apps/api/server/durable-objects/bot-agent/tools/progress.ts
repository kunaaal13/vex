import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { progressNotice } from "@vex/core/notify/push-messages"
import { NotifyMeInput, notifyMeOutput, notifyPushAllowed } from "@vex/core/tools/notify-me"
import { getAgentByName } from "agents"

import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { requestProgressPush } from "./progress-dispatch"

/**
 * `notify_me`: the call itself is the chat's progress line (the timeline draws it as one). In the
 * user's own chat, while nobody has this bot open, it also pushes, at most once per
 * `NOTIFY_ME_PUSH_GAP_MS` per chat; the hub applies mute and quiet hours as for any update.
 */
export async function notifyMe(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const parsed = NotifyMeInput.safeParse(call.input)

  if (!parsed.success) {
    return { ok: false, output: `Invalid update: ${parsed.error.issues[0]?.message ?? ""}` }
  }

  const signal = turn.stop.signal
  const source = { threadId: turn.threadId, callId: call.callId }
  const requested = await requestProgressPush(signal, {
    // Background turns tell the user once when they end; progress stays in the chat.
    allowed: (now) =>
      !turn.background &&
      [...host.getConnections()].length === 0 &&
      notifyPushAllowed(host.state.progressPushes.get(turn.threadId), now),
    prepare: async () => {
      const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

      if (signal.aborted) return null

      const bot = await hub.getBot(turn.botId)

      return bot ? { hub, bot } : null
    },
    claim: (now) => host.state.progressPushes.set(turn.threadId, now),
    send: ({ hub, bot }) => hub.notify(progressNotice(bot, source, parsed.data.message)),
  })

  return { ok: true, output: notifyMeOutput(requested) }
}
