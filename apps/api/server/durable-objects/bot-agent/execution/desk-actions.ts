import { DeskRunInput } from "@vex/core/desk/schema"

import { send } from "../conversation/chats"
import type { BotHost } from "../host"

/** Dispatches a Desk choice or action in its original chat. */
export async function deskRun(
  host: BotHost,
  input: DeskRunInput,
): Promise<{ turnId: number | null }> {
  const { threadId, text, clientId, tool, decision } = DeskRunInput.parse(input)

  if (tool && !decision) host.state.deskAllows.set(clientId, tool)

  try {
    return await send(host, { threadId, text, clientId, attachments: [] }, "automation")
  } catch (cause) {
    host.state.deskAllows.delete(clientId)

    throw cause
  }
}

/** The Desk allowance waiting for this chat's next foreground turn, taken once. */
export function takeDeskAllow(host: BotHost, clientId: string | null): string | null {
  if (!clientId) return null

  const tool = host.state.deskAllows.get(clientId) ?? null

  host.state.deskAllows.delete(clientId)

  return tool
}
