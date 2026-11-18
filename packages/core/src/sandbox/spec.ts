/**
 * What a sandbox box is, with no provider, transport or clock in it. An adapter translates a
 * `BoxSpec` into its own API; the cost policy reads its idle windows. Pure.
 */

/** The workloads Vex places in a sandbox; each has one size and one idle policy. */
export type BoxClass = "interactive" | "batch" | "service"

/** What a box gets, in the units providers bill: vCPU, GiB of memory, GiB of disk. */
export interface BoxSize {
  cpu: number
  memoryGb: number
  diskGb: number
}

/** What a provider says a box is doing now. A `gone` box has to be created again. */
export type BoxState = "starting" | "running" | "suspended" | "gone"

/** When an idle box is suspended, and how long after that it is destroyed. Null keeps it forever. */
export interface IdlePolicy {
  suspendAfterMs: number
  destroyAfterMs: number | null
}

/** A box request: its class, the size to run, the image to boot, and when it may be reclaimed. */
export interface BoxSpec {
  boxClass: BoxClass
  size: BoxSize
  image: string
  idle: IdlePolicy
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const SIZES = {
  interactive: { cpu: 2, memoryGb: 4, diskGb: 20 },
  batch: { cpu: 4, memoryGb: 8, diskGb: 40 },
  service: { cpu: 2, memoryGb: 4, diskGb: 20 },
} satisfies Record<BoxClass, BoxSize>

const IDLE = {
  interactive: { suspendAfterMs: 10 * MINUTE, destroyAfterMs: null },
  batch: { suspendAfterMs: 2 * MINUTE, destroyAfterMs: HOUR },
  service: { suspendAfterMs: 30 * MINUTE, destroyAfterMs: 24 * HOUR },
} satisfies Record<BoxClass, IdlePolicy>

/** When this class of box is suspended and destroyed. */
export function idlePolicy(boxClass: BoxClass): IdlePolicy {
  return { ...IDLE[boxClass] }
}

/** The full request for a box of this class booting this image. */
export function boxSpec(boxClass: BoxClass, image: string): BoxSpec {
  return { boxClass, size: { ...SIZES[boxClass] }, image, idle: idlePolicy(boxClass) }
}
