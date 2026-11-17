import { DeskRunInput } from "@vex/core/desk/schema"

import { send } from "../conversation/chats"
import type { BotHost } from "../host"

/**
 * DO RPC from the UserHub: the user tapped a Desk card's action. Posts its text in the card's
 * chat as the user and lets the action's tool run once in the turn that answers it.
 */
export async function deskRun(
  host: BotHost,
  input: DeskRunInput,
): Promise<{ turnId: number | null }> {
  const { threadId, text, clientId, tool } = DeskRunInput.parse(input)

  if (tool) host.state.deskAllows.set(threadId, tool)

  return send(host, { threadId, text, clientId, attachments: [] })
}

/** The Desk allowance waiting for this chat's next foreground turn, taken once. */
export function takeDeskAllow(host: BotHost, threadId: number): string | null {
  const tool = host.state.deskAllows.get(threadId) ?? null

  host.state.deskAllows.delete(threadId)

  return tool
}
