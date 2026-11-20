import type { RunnerTurnMessage } from "@vex/core/protocol/runner"
import { isUndefined } from "@vex/core/shared/guards"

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
export const MAX_BUFFERED = 5000

/**
 * How much unacknowledged output a turn keeps for replay, measured as the messages' JSON length
 * (about their bytes on the wire). Past it the oldest go too, with the same gap on replay.
 */
export const MAX_BUFFERED_BYTES = 16 * 1024 * 1024

/** Below this many spent slots the buffer is not worth copying down. */
const COMPACT_AFTER = 1024

/** A kept message and its JSON length. */
interface Kept {
  message: RunnerTurnMessage
  size: number
}

/**
 * One turn's outgoing messages, numbered 1, 2, 3… and kept until the hub acknowledges them, so a
 * reconnect replays exactly what the hub missed. Pure: sending is the caller's job.
 */
export class TurnLog {
  private seq = 0
  private acked = 0
  /** Kept messages, oldest first, from `head`; slots before it are spent. */
  private buffer: (Kept | undefined)[] = []
  private head = 0
  private bytes = 0
  private ended = false

  constructor(readonly turnId: string) {}

  /** Numbers and keeps a message; returns it ready to send. */
  append(message: UnnumberedTurnMessage): RunnerTurnMessage {
    this.seq += 1

    const numbered: RunnerTurnMessage = { ...message, seq: this.seq }
    const size = JSON.stringify(numbered).length

    this.buffer.push({ message: numbered, size })
    this.bytes += size

    // The oldest go first; the newest always stays, so a turn's last message is never lost here.
    while (this.kept > 1 && (this.kept > MAX_BUFFERED || this.bytes > MAX_BUFFERED_BYTES)) {
      this.dropOldest()
    }

    this.compact()

    if (numbered.type === "turn.done" || numbered.type === "turn.failed") this.ended = true

    return numbered
  }

  /** Frees everything up to `seq`, which the hub has. */
  ack(seq: number): void {
    this.acked = Math.max(this.acked, seq)

    while (this.kept > 0 && (this.buffer[this.head]?.message.seq ?? Infinity) <= this.acked) {
      this.dropOldest()
    }

    this.compact()
  }

  /**
   * The messages after `seq`, oldest first, to resend on reconnect. When some were evicted, the
   * first one is past `seq + 1`, and the hub fails the turn on that gap.
   */
  after(seq: number): RunnerTurnMessage[] {
    this.ack(seq)

    const pending: RunnerTurnMessage[] = []

    for (let at = this.head; at < this.buffer.length; at++) {
      const kept = this.buffer[at]

      if (kept) pending.push(kept.message)
    }

    return pending
  }

  /** The last `seq` handed out. */
  get lastSeq(): number {
    return this.seq
  }

  /** Whether the turn has ended and the hub has its last message, so the log can go. */
  get settled(): boolean {
    return this.ended && this.acked >= this.seq
  }

  /** How many messages are kept. */
  private get kept(): number {
    return this.buffer.length - this.head
  }

  /** Forgets the oldest kept message, freeing it at once. */
  private dropOldest(): void {
    const oldest = this.buffer[this.head]

    if (!isUndefined(oldest)) this.bytes -= oldest.size

    this.buffer[this.head] = undefined
    this.head += 1
  }

  /** Copies the kept messages down once spent slots are most of the buffer: amortized O(1). */
  private compact(): void {
    if (this.head < COMPACT_AFTER || this.head * 2 < this.buffer.length) return

    this.buffer = this.buffer.slice(this.head)
    this.head = 0
  }
}
