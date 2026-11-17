import type { RunnerTurnMessage } from "@vex/core/protocol/runner"

/** A turn message before it is numbered: the log adds `seq`. */
export type UnnumberedTurnMessage = RunnerTurnMessage extends infer Message
  ? Message extends RunnerTurnMessage
    ? Omit<Message, "seq">
    : never
  : never

/**
 * How many unacknowledged messages a turn keeps for replay. The hub acks every few dozen, so
 * this only fills while the runner is offline; past it the oldest go, and the hub fails the turn
 * on the gap instead of showing half a reply.
 */
const MAX_BUFFERED = 5000

/**
 * One turn's outgoing messages, numbered 1, 2, 3… and kept until the hub acknowledges them, so a
 * reconnect replays exactly what the hub missed. Pure: sending is the caller's job.
 */
export class TurnLog {
  private seq = 0
  private acked = 0
  private buffer: RunnerTurnMessage[] = []
  private ended = false

  constructor(readonly turnId: string) {}

  /** Numbers and keeps a message; returns it ready to send. */
  append(message: UnnumberedTurnMessage): RunnerTurnMessage {
    this.seq += 1

    const numbered: RunnerTurnMessage = { ...message, seq: this.seq }

    this.buffer.push(numbered)

    if (this.buffer.length > MAX_BUFFERED) this.buffer.shift()

    if (numbered.type === "turn.done" || numbered.type === "turn.failed") this.ended = true

    return numbered
  }

  /** Frees everything up to `seq`, which the hub has. */
  ack(seq: number): void {
    this.acked = Math.max(this.acked, seq)
    this.buffer = this.buffer.filter((message) => message.seq > this.acked)
  }

  /** The messages after `seq`, oldest first, to resend on reconnect. */
  after(seq: number): RunnerTurnMessage[] {
    this.ack(seq)

    return [...this.buffer]
  }

  /** The last `seq` handed out. */
  get lastSeq(): number {
    return this.seq
  }

  /** Whether the turn has ended and the hub has its last message, so the log can go. */
  get settled(): boolean {
    return this.ended && this.acked >= this.seq
  }
}
