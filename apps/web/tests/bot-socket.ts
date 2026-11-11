import type { BotSocket } from "../src/shared/api/bot-socket-pool"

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

  emit(type: string, data?: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) })

    for (const listener of this.listeners.get(type) ?? []) listener(event)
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

  reply(method: string, value: unknown) {
    const index = this.calls.findIndex((call) => call.method === method)
    const call = this.calls.splice(index, 1)[0]

    if (index < 0 || !call) throw new Error(`No pending ${method} call`)

    call.resolve(value)
  }
}
