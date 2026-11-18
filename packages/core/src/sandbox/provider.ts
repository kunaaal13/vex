/**
 * The one way Vex drives a sandbox, whichever provider runs it. No provider name appears here:
 * `id` is whatever the adapter calls itself, and nothing above this interface reads it.
 */

import type { RateCard } from "./cost"
import type { BoxSpec } from "./spec"

/** What a provider says a box is doing now. A `gone` box has to be created again. */
export type BoxState = "starting" | "running" | "suspended" | "gone"

/** A box's state and, once it is running, the HTTP address that reaches it. */
export interface BoxStatus {
  state: BoxState
  endpoint: string | null
}

/** Lifecycle of one box: create it, wake it, put it down, throw it away, ask what it is doing. */
export interface SandboxProvider {
  /** The adapter's own name, for logs and stored box records. */
  readonly id: string
  /** Creates a box from the spec and returns the provider's id for it. */
  create(spec: BoxSpec): Promise<string>
  /** Wakes a suspended box. Call `status` first; resuming a running box is the provider's error. */
  resume(boxId: string): Promise<void>
  /** Puts a box down, keeping its disk for the next resume. */
  suspend(boxId: string): Promise<void>
  /** Throws the box and its disk away. */
  destroy(boxId: string): Promise<void>
  /** What the box is doing now. An unknown id answers `gone`. */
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
