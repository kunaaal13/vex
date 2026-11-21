import { DeskRunInput } from "@vex/core/desk/schema"

import { send } from "../conversation/chats"
import type { BotHost } from "../host"

/** Dispatches a Desk choice or action in its original chat. */
export async function deskRun(
  host: BotHost,
  input: DeskRunInput,
): Promise<{ turnId: number | null }> {
  const { threadId, text, clientId, tool, decision } = DeskRunInput.parse(input)

  // Bound to this message's client id: only the turn that answers it may take the allowance.
  if (tool && !decision) host.state.deskAllows.set(clientId, tool)

  try {
    return await send(
      host,
      { threadId, text, clientId, attachments: [] },
      decision ? "desk-decision" : "desk",
    )
  } catch (cause) {
    host.state.deskAllows.delete(clientId)

    throw cause
  }
}

/** The Desk allowance for the turn that `clientId` started, taken once. */
export function takeDeskAllow(
  host: Pick<BotHost, "state">,
  clientId: string | null,
): string | null {
  if (!clientId) return null

  const tool = host.state.deskAllows.get(clientId) ?? null

  host.state.deskAllows.delete(clientId)

  return tool
}
