import { DeskRunInput } from "@vex/core/desk/schema"

import { send } from "../conversation/chats"
import type { BotHost } from "../host"

/** Dispatches a Desk choice or action in its original chat. */
export async function deskRun(
  host: BotHost,
  input: DeskRunInput,
): Promise<{ turnId: number | null }> {
  const { threadId, text, clientId, tool, decision } = DeskRunInput.parse(input)

  if (tool && !decision) host.state.deskAllows.set(threadId, tool)

  return send(
    host,
    { threadId, text, clientId, attachments: [] },
    decision ? "desk-decision" : "composer",
  )
}

/** The Desk allowance waiting for this chat's next foreground turn, taken once. */
export function takeDeskAllow(host: BotHost, threadId: number): string | null {
  const tool = host.state.deskAllows.get(threadId) ?? null

  host.state.deskAllows.delete(threadId)

  return tool
}
