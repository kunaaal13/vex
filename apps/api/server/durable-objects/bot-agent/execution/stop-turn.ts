import { cliTurnKey } from "@vex/core/engines/delivery"
import { openCards } from "@vex/server/chat/card-queries"

import type { TurnTools } from "../types"

type RunningTurn = Pick<TurnTools, "botId" | "turnId" | "userId" | "cli">

interface StopEffects {
  expireCard(cardId: string): void
  stopCli(cli: NonNullable<RunningTurn["cli"]>, userId: string, key: string): Promise<void>
}

/** Attempts card cleanup without making remote cancellation depend on it. */
export async function stopRunningTurn(
  storage: DurableObjectStorage,
  turn: RunningTurn,
  effects: StopEffects,
): Promise<void> {
  for (const card of cardsDuringStop(storage)) {
    if (card.turn_id !== turn.turnId) continue

    try {
      effects.expireCard(card.id)
    } catch {
      console.warn("Could not expire a card while stopping a turn")
    }
  }

  if (turn.cli) await effects.stopCli(turn.cli, turn.userId, cliTurnKey(turn.botId, turn.turnId))
}

function cardsDuringStop(storage: DurableObjectStorage): ReturnType<typeof openCards> {
  try {
    return openCards(storage)
  } catch {
    console.warn("Could not read cards while stopping a turn")

    return []
  }
}
