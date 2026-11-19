import type { z } from "zod"

import type { BotSocket } from "../shared/api/bot-socket-pool"

/** A JSON value as it crosses the socket: a frame the server sends or a call's reply. */
type WireJson = z.infer<ReturnType<typeof z.json>>

interface PendingCall {
  method: string
  args: unknown[]
  /** A method, so a call's typed `resolve` fits; tests resolve it with the reply they want. */
  resolve(value: unknown): void
  reject(reason: Error): void
}

/** Controllable SDK transport for lifecycle, snapshot, and replay tests. */
export class TestBotSocket implements BotSocket {
  readyState = 0
  closes = 0
  calls: PendingCall[] = []
  private listeners = new Map<string, Set<(event: MessageEvent) => void>>()

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    const listeners = this.listeners.get(type) ?? new Set()

    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  call<T>(method: string, args: unknown[] = []): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.calls.push({ method, args, resolve, reject })
    })
  }

  private dispatch(event: MessageEvent) {
    for (const listener of this.listeners.get(event.type) ?? []) listener(event)
  }

  emit(type: string, data?: WireJson) {
    this.dispatch(new MessageEvent(type, { data: JSON.stringify(data) }))
  }

  /** The server closed for good with `code` and `reason`: the SDK never reconnects a policy close. */
  endSession(code = 1008, reason = "Session ended") {
    this.readyState = 3

    for (const call of this.calls.splice(0))
      call.reject(new Error(`Agent connection closed: ${reason}`))

    const event = new MessageEvent("close")

    Object.defineProperty(event, "code", { value: code })
    Object.defineProperty(event, "reason", { value: reason })
    this.dispatch(event)
  }

  open() {
    this.readyState = 1
    this.emit("open")
  }

  close() {
    this.closes += 1
    this.readyState = 3

    for (const call of this.calls.splice(0)) call.reject(new Error("Socket closed"))

    this.emit("close")
  }

  reply(method: string, value: WireJson) {
    const index = this.calls.findIndex((call) => call.method === method)
    const call = this.calls.splice(index, 1)[0]

    if (index < 0 || !call) throw new Error(`No pending ${method} call`)

    call.resolve(value)
  }
}
