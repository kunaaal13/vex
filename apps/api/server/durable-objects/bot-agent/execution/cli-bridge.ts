import type { PermissionAsk } from "@vex/core/engines/acp-events"
import type { EngineEvent } from "@vex/core/engines/events"
import type { AcpBridge } from "@vex/engines/acp-client"
import { RpcTarget } from "cloudflare:workers"
import { z } from "zod"

/** The platform's mark on a DO call that failed because the object restarted (a deploy, a reset). */
const Retryable = z.object({ retryable: z.literal(true) })

/** Whether a failed DO RPC may be tried again: the other object restarted mid-call. */
export function isRetryable(cause: unknown): boolean {
  return Retryable.safeParse(cause).success
}

/** The BotAgent end of a CLI turn, handed to the Sandbox over DO RPC. */
export class CliBridge extends RpcTarget implements AcpBridge {
  constructor(
    private readonly onEvent: (event: EngineEvent) => void,
    private readonly onPermission: (ask: PermissionAsk) => Promise<boolean>,
  ) {
    super()
  }

  event(event: EngineEvent): void {
    this.onEvent(event)
  }

  permission(ask: PermissionAsk): Promise<boolean> {
    return this.onPermission(ask)
  }
}
