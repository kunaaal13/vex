import type { JsonValue } from "@vex/core/utils/json"
import type { MessageEvent as RuntimeMessageEvent, Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

/** A WebSocket returned by the local workerd binding, not a network client. */
export type RuntimeSocket = NonNullable<RuntimeResponse["webSocket"]>

const Reply = z.object({
  type: z.literal("rpc"),
  id: z.string(),
  success: z.boolean(),
  result: z.json().optional(),
  error: z.string().optional(),
})

/** Exercises the real Agents callable wire, ignoring unrelated initial state frames. */
export function callSocket(
  socket: RuntimeSocket,
  id: string,
  method:
    | "listBots"
    | "testPush"
    | "setNotificationSettings"
    | "setUserMemory"
    | "createBot"
    | "deleteBot"
    | "createThread"
    | "createRunnerPairing"
    | "provisionManagedComputer"
    | "removeManagedComputer"
    | "subscribe"
    | "send"
    | "answer"
    | "saveRoutine"
    | "runRoutineNow"
    | "desk"
    | "actOnDeskCard"
    | "stop"
    | "listQueue"
    | "unqueue"
    | "resumeQueue"
    | "addStandingPermission"
    | "listModels"
    | "startEngineLogin"
    | "submitEngineLogin"
    | "engineLoginStatus"
    | "setApiKey"
    | "removeApiKey"
    | "replaceSecret"
    | "deleteSecret"
    | "setCustomProvider"
    | "connectMcpServer"
    | "setBotServers"
    | "connectPlugin"
    | "disconnectPlugin"
    | "installTemplate"
    | "updateBot"
    | "uninstallRunner"
    | "renameRunner"
    | "deleteRunner"
    | "updateProject"
    | "deleteProject",
  args: JsonValue[] = [],
  timeoutMs = 5_000,
): Promise<z.infer<typeof Reply>> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      socket.removeEventListener("message", onMessage)
      socket.removeEventListener("close", onClose)
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`Socket closed before ${method} answered`))
    }
    const onMessage = (event: RuntimeMessageEvent) => {
      const text = z.string().safeParse(event.data)

      if (!text.success) return

      try {
        const reply = Reply.safeParse(JSON.parse(text.data))

        if (!reply.success || reply.data.id !== id) return

        cleanup()
        resolve(reply.data)
      } catch (cause) {
        cleanup()
        reject(cause)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`No socket reply for ${method}`))
    }, timeoutMs)

    socket.addEventListener("message", onMessage)
    socket.addEventListener("close", onClose)
    socket.send(JSON.stringify({ type: "rpc", id, method, args }))
  })
}
