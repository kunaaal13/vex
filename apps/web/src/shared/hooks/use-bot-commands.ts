import { useCallback, useMemo } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import { SessionChangedError } from "@/shared/api/bot-socket-pool"

import { useAbortable } from "./use-abortable"
import { useRetireOnChange } from "./use-retire-on-change"

/** RPCs on one bot of the signed-in account, over its shared socket. */
export interface BotCommands {
  /**
   * A command whose result this component applies. It rejects with `SessionChangedError` when
   * the component unmounts or switches bot before the reply, so a stale result never lands.
   */
  call: <T = unknown>(method: string, args?: unknown[]) => Promise<T>
  /**
   * An account-scoped read that outlives this component: use it as a Query `queryFn`, whose
   * shared snapshot other observers still want after the one that started it unmounts.
   */
  query: <T = unknown>(method: string, args?: unknown[]) => Promise<T>
}

/** Commands only: the socket opens on the first RPC and closes after an idle grace period. */
export function useBotCommands(botId: number): BotCommands {
  const { pool } = useBotAccount()
  const scope = useAbortable()

  // Results started for the previous bot must not apply to this one.
  useRetireOnChange(botId, () => scope.abort())

  const call = useCallback(
    async <T>(method: string, args: unknown[] = []): Promise<T> => {
      const signal = scope.signal()

      if (signal.aborted) throw new SessionChangedError()

      const result = await pool.call<T>(botId, method, args)

      if (signal.aborted) throw new SessionChangedError()

      return result
    },
    [pool, botId, scope],
  )

  const query = useCallback(
    <T>(method: string, args: unknown[] = []) => pool.call<T>(botId, method, args),
    [pool, botId],
  )

  return useMemo(() => ({ call, query }), [call, query])
}
