import type { RunnerCapability } from "@vex/core/protocol/runner"
import { z } from "zod"

const ORIGIN = "https://api.instabox.sh"

/** How long the legacy one-machine setup keeps a lease awake. */
export const LEASE_SECONDS = 10 * 60
export const LEASE_MS = LEASE_SECONDS * 1000
const MANAGED_LEASE_SECONDS = 60 * 60

/** HTTP transport for InstaBox requests from the Worker. */
export type InstaBoxFetch = (url: string, init: RequestInit) => Promise<Response>

/** A leased turn must stop at expiry and finish adapter cleanup before it ends. */
export const PILOT_CAPABILITIES = [
  "turn-deadline",
  "turn-cleanup",
] as const satisfies readonly RunnerCapability[]

const PilotMapping = z.strictObject({
  userId: z.string().min(1),
  runnerId: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  machineId: z.string().regex(/^m_[a-zA-Z0-9_-]+$/),
  apiKey: z.string().regex(/^ibk_[a-zA-Z0-9_-]+$/),
})

const PilotSecret = z.union([
  PilotMapping.transform((mapping) => [mapping]),
  z.array(PilotMapping).min(1).max(20),
])

type PilotMapping = z.infer<typeof PilotMapping>

function parseMappings(secret: string): PilotMapping[] | null {
  try {
    const parsed = PilotSecret.safeParse(JSON.parse(secret))

    if (!parsed.success) return null

    const mappings = parsed.data
    const users = new Set(mappings.map((mapping) => mapping.userId))
    const machines = new Set(mappings.map((mapping) => mapping.machineId))

    return users.size === mappings.length && machines.size === mappings.length ? mappings : null
  } catch {
    return null
  }
}

const Machine = z.object({
  id: z.string(),
  suspendable: z.literal(true).optional(),
  autoSuspendAfterSeconds: z
    .int()
    .min(1)
    .max(5 * 60),
  maxRunMinutes: z.int().min(1).max(15),
  spec: z.object({
    vcpus: z.int().min(1).max(4),
    memMiB: z.int().min(1).max(8192),
    persistentDiskGiB: z.int().min(1).max(20),
    gpus: z.literal(0).optional(),
  }),
  lease: z.never().optional(),
})

/** The smallest paid Linux size and normal idle-pause settings for a Vex cloud computer. */
export const MANAGED_SPEC = { vcpus: 2, memMiB: 4096, autoSuspendAfterSeconds: 300 } as const

const ManagedLimits = z.object({
  id: z.string(),
  suspendable: z.literal(true).optional(),
  autoSuspendAfterSeconds: z.int().min(1).max(MANAGED_SPEC.autoSuspendAfterSeconds),
  spec: z.object({
    vcpus: z.literal(MANAGED_SPEC.vcpus),
    memMiB: z.literal(MANAGED_SPEC.memMiB),
    persistentDiskGiB: z.int().min(1).max(20),
    gpus: z.literal(0).optional(),
  }),
  lease: z.never().optional(),
})

const ActivityLease = z.object({
  id: z.string(),
  machineId: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
})

/** What one pilot turn needs of the machine, so a test can stand in for InstaBox. */
export interface PilotMachine {
  /** The dedicated Vex runner paired from this machine. */
  readonly runnerId: string
  /** Bound for a lease whose provider response was lost. */
  readonly leaseMs?: number
  /** Check the machine's size and runtime cap before waking it. */
  checkLimits(signal: AbortSignal): Promise<void>
  /** Wakes an idle-paused machine for one task lease and answers when that lease ends. */
  wake(leaseId: string, signal: AbortSignal): Promise<number>
  /** Releases a lease without waking the machine. */
  release(leaseId: string): Promise<void>
}

/** One explicitly mapped computer in a dedicated customer-owned InstaBox workspace. */
export class InstaBoxPilot implements PilotMachine {
  /** Only the configured account's RunnerHub can access its machine. */
  static forUser(secret: string | undefined, userId: string | undefined): InstaBoxPilot | null {
    if (!secret || !userId) return null

    const mapping = parseMappings(secret)?.find((entry) => entry.userId === userId)

    return mapping ? new InstaBoxPilot(mapping) : null
  }

  /** Connects an already provisioned Vex machine to the turn relay. */
  static forManaged(
    apiKey: string,
    machineId: string,
    runnerId: string,
    send: InstaBoxFetch,
  ): InstaBoxPilot {
    return new InstaBoxPilot({ apiKey, machineId, runnerId }, true, send)
  }

  private constructor(
    private readonly config: Pick<PilotMapping, "apiKey" | "machineId" | "runnerId">,
    private readonly managed = false,
    private readonly send: InstaBoxFetch = (input, init) => fetch(input, init),
  ) {}

  /** The dedicated Vex runner paired from this machine. */
  get runnerId(): string {
    return this.config.runnerId
  }

  /** The provider's maximum lease for a managed computer, or the legacy pilot's shorter limit. */
  get leaseMs(): number {
    return this.leaseSeconds * 1000
  }

  private get leaseSeconds(): number {
    return this.managed ? MANAGED_LEASE_SECONDS : LEASE_SECONDS
  }

  private async request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    const { apiKey, machineId } = this.config

    try {
      const response = await this.send(`${ORIGIN}/v1/machines/${machineId}${path}`, {
        ...init,
        headers: { "X-API-Key": apiKey, "Content-Type": "application/json" },
        redirect: "manual",
        signal,
      })

      if (response.ok) return response
    } catch {
      signal.throwIfAborted()
    }

    throw new Error("InstaBox could not prepare this computer. Check its status and try again.")
  }

  /** Check the machine's size and runtime cap before waking it. */
  async checkLimits(signal: AbortSignal): Promise<void> {
    const response = await this.request("", { method: "GET", cache: "no-store" }, signal)
    const limits = this.managed ? ManagedLimits : Machine
    const machine = limits.safeParse(await response.json().catch(() => null))

    if (!machine.success || machine.data.id !== this.config.machineId) {
      throw new Error("This InstaBox computer does not meet the Vex resource limits.")
    }
  }

  /** One task lease wakes an idle-paused machine and expires without a renewal. */
  async wake(leaseId: string, signal: AbortSignal): Promise<number> {
    const response = await this.request(
      `/activity-leases/${leaseId}`,
      { method: "PUT", body: JSON.stringify({ ttlSeconds: this.leaseSeconds }) },
      signal,
    )
    const lease = ActivityLease.safeParse(await response.json().catch(() => null))

    if (
      !lease.success ||
      lease.data.id !== leaseId ||
      lease.data.machineId !== this.config.machineId
    ) {
      throw new Error("InstaBox did not confirm the task lease.")
    }

    return Math.min(Date.parse(lease.data.expiresAt), Date.now() + this.leaseMs)
  }

  /** Release the lease when the turn ends. This call does not wake the machine. */
  async release(leaseId: string): Promise<void> {
    await this.request(
      `/activity-leases/${leaseId}`,
      { method: "DELETE" },
      AbortSignal.timeout(5_000),
    )
  }
}
