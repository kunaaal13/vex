/**
 * The one way Vex drives a sandbox, whichever provider runs it. No provider name appears here:
 * `id` is whatever the adapter calls itself, and nothing above this interface reads it.
 */

import type { RateCard } from "./cost"
import type { BoxSpec, BoxState } from "./spec"

/** A box's state and, once it is running, the HTTP address that reaches it. */
export interface BoxStatus {
  state: BoxState
  endpoint: string | null
}

/** Lifecycle of one box: create it, wake it, put it down, throw it away, ask what it is doing. */
export interface SandboxProvider {
  /** The adapter's own name, for logs and stored box records. */
  readonly id: string
  /**
   * Creates a box from the spec and returns the provider's id for it. The key makes the call
   * idempotent: a retry with the same key adopts the box the first call made instead of billing a
   * second one, so a create that timed out after the provider accepted it still has a name.
   */
  create(spec: BoxSpec, idempotencyKey: string): Promise<string>
  /** Wakes a suspended box. Call `status` first; resuming a running box is the provider's error. */
  resume(boxId: string): Promise<void>
  /** Puts a box down, keeping its disk for the next resume. Fails when the box is not suspended after. */
  suspend(boxId: string): Promise<void>
  /** Throws the box and its disk away. A box the provider no longer has counts as destroyed. */
  destroy(boxId: string): Promise<void>
  /** What the box is doing now. A box the provider no longer has answers `gone`. */
  status(boxId: string): Promise<BoxStatus>
}

/**
 * What a provider charges and whether its published rates were readable when this was written.
 * An unverified provider has no card and nothing places a box on it by default.
 */
export interface ProviderInfo {
  id: string
  verified: boolean
  /** Null when the provider publishes no rate we could read. */
  card: RateCard | null
}
