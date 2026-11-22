import type { ManagedComputerStatus } from "@vex/core/protocol/runner"
import { sha256Text } from "@vex/core/utils/hash"
import { mintPairToken } from "@vex/server/auth/pair-token"
import { z } from "zod"

import type { ManagedInstaBox, ManagedRunnerRelease } from "./managed-instabox"
import type { RunnerRegistry } from "./registry"
import { PilotReservation } from "./reservation"

const STORAGE_KEY = "managed-cloud-computer"
const OPERATION_WAIT_MS = 15_000
const Computer = z.object({
  runnerId: z.uuid(),
  createKey: z.uuid(),
  createOperation: z.string().optional(),
  machineId: z.string().optional(),
  removeKey: z.uuid().optional(),
  removeOperation: z.string().optional(),
  removed: z.boolean().optional(),
  ready: z.boolean(),
})

type Computer = z.infer<typeof Computer>

/** A removal receipt or a setup that must recover its create request first. */
export type ManagedComputerRemoval =
  | { state: "removed"; runnerId: string }
  | { state: "setup-incomplete" }
  | null

/** The subscriber's one cloud computer. Its provider credentials stay in the Worker. */
export class ManagedComputer {
  private computer: Computer | null = null
  private busy = false

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly registry: RunnerRegistry,
    private readonly provider: ManagedInstaBox | null,
    private readonly release: ManagedRunnerRelease | null,
    private readonly origin: string,
    private readonly gatewaySecret: string,
    private readonly userId: string,
  ) {}

  /** Restores the mapping before this hub relays any runner work. */
  async load(): Promise<void> {
    const stored = await this.storage.get(STORAGE_KEY)

    this.computer = Computer.optional().parse(stored) ?? null
  }

  /** Current state for the Computers page. */
  status(): ManagedComputerStatus {
    if (!this.computer) {
      return { state: this.provider && this.release ? "available" : "unavailable" }
    }

    const { runnerId, removeKey, ready } = this.computer

    if (removeKey) return { state: "removing", runnerId }

    return { state: ready ? "ready" : "setting-up", runnerId }
  }

  /** Whether the account has a cloud computer, in any state short of removed. */
  present(): boolean {
    return Boolean(this.computer && !this.computer.removed)
  }

  /** Whether a setup or removal is running right now and may hold the machine's claim. */
  get changing(): boolean {
    return this.busy
  }

  /** Identifies this user's runner even if provisioning, removal or credentials are incomplete. */
  owns(runnerId: string): boolean {
    return this.computer?.runnerId === runnerId
  }

  /** Returns the verified provider target for wake and idle suspension. */
  machine() {
    const computer = this.computer

    if (!computer?.ready || !computer.machineId || computer.removeKey) return null

    return this.provider?.machine(computer.machineId, computer.runnerId) ?? null
  }

  /** Creates the machine on demand and pairs it. Retries resume the same provider operation. */
  async provision(): Promise<void> {
    const release = this.release

    if (!release) throw new Error("Vex cloud computer setup is unavailable.")

    const provider = this.requireProvider()

    if (this.busy) throw new Error("Your cloud computer is already being updated.")

    this.busy = true

    try {
      const computer = this.computer ?? {
        runnerId: crypto.randomUUID(),
        createKey: crypto.randomUUID(),
        ready: false,
      }

      if (computer.removeKey) throw new Error("Finish removing the cloud computer first.")

      if (computer.ready) return

      if (!this.computer) await this.save(computer)

      const machineId = await this.ensureMachine(provider, computer)
      const { code } = this.registry.createPairCode(computer.runnerId)
      const token = await mintPairToken(this.gatewaySecret, this.userId, code)

      await provider.bootstrap(machineId, this.origin, release, token)

      if (!this.registry.rows().some((runner) => runner.id === computer.runnerId)) {
        throw new Error("The cloud computer did not pair. Try setting it up again.")
      }

      await this.save({ ...computer, machineId, ready: true })
    } finally {
      this.busy = false
    }
  }

  /** Deletes the VM, keeping the mapping until the provider confirms removal. */
  async remove(): Promise<ManagedComputerRemoval> {
    const computer = this.computer

    if (!computer) return null

    if (computer.removed) return { state: "removed", runnerId: computer.runnerId }

    if (this.busy) throw new Error("Your cloud computer is already being updated.")

    const provider = this.requireProvider()
    const removeKey = computer.removeKey ?? crypto.randomUUID()
    const claim = new PilotReservation(this.storage, computer.runnerId)
    const now = Date.now()

    this.busy = true

    try {
      const claimed = await claim.claim(removeKey, now + 60_000, now)

      if (!claimed) {
        throw new Error("Wait for work on the cloud computer to finish before removing it.")
      }

      try {
        const machineId = computer.machineId ?? (await this.existingMachine(provider, computer))

        // Replay the original create key via setup if InstaBox may still accept that request.
        if (!machineId && !computer.createOperation) return { state: "setup-incomplete" }

        const removing = { ...computer, machineId, removeKey }

        await this.save(removing)
        await this.deleteMachine(provider, removing)

        this.registry.deleteRunner(computer.runnerId)
        await this.save({ ...removing, removed: true })

        return { state: "removed", runnerId: computer.runnerId }
      } finally {
        await claim.release(removeKey)
      }
    } finally {
      this.busy = false
    }
  }

  /** Clears the removal receipt only after the user hub has unassigned the runner. */
  async finishRemoval(runnerId: string): Promise<void> {
    if (!this.computer?.removed || this.computer.runnerId !== runnerId) return

    await this.storage.delete(STORAGE_KEY)
    this.computer = null
  }

  private requireProvider(): ManagedInstaBox {
    if (!this.provider) throw new Error("Vex cloud computers are unavailable.")

    return this.provider
  }

  private ownerKey(): Promise<string> {
    return sha256Text(`${new URL(this.origin).origin}\n${this.userId}`)
  }

  private async save(computer: Computer): Promise<void> {
    await this.storage.put(STORAGE_KEY, computer)
    this.computer = computer
  }

  private async existingMachine(
    provider: ManagedInstaBox,
    computer: Computer,
  ): Promise<string | undefined> {
    if (computer.createOperation) {
      const operation = await this.waitForOperation(provider, computer.createOperation)

      if (operation.state === "succeeded" && operation.machineId) return operation.machineId
    }

    return (await provider.find(await this.ownerKey()))?.id
  }

  private async ensureMachine(provider: ManagedInstaBox, computer: Computer): Promise<string> {
    if (computer.machineId) return computer.machineId

    const ownerKey = await this.ownerKey()
    const existing = computer.createOperation ? null : await provider.find(ownerKey)

    if (existing && !existing.operationId) {
      await this.save({ ...computer, machineId: existing.id })

      return existing.id
    }

    const createOperation =
      computer.createOperation ??
      existing?.operationId ??
      (await provider.create(ownerKey, computer.createKey))

    await this.save({ ...computer, createOperation })

    const operation = await this.waitForOperation(provider, createOperation)

    if (operation.state === "failed") {
      const recovered = await provider.find(ownerKey)

      if (recovered) {
        await this.save({ ...computer, machineId: recovered.id })

        return recovered.id
      }

      await this.save({ ...computer, createOperation: undefined, createKey: crypto.randomUUID() })

      throw new Error("InstaBox could not start the cloud computer. Try again.")
    }

    if (!operation.machineId) throw new Error("InstaBox did not return a cloud computer.")

    await this.save({ ...computer, createOperation, machineId: operation.machineId })

    return operation.machineId
  }

  private async deleteMachine(provider: ManagedInstaBox, computer: Computer): Promise<void> {
    const { machineId, removeKey } = computer

    if (!machineId || !removeKey) return

    const removal = computer.removeOperation ?? (await provider.remove(machineId, removeKey))

    if (!removal) return

    await this.save({ ...computer, removeOperation: removal })

    const operation = await this.waitForOperation(provider, removal)

    if (operation.state === "succeeded") return

    await this.save({ ...computer, removeOperation: undefined, removeKey: crypto.randomUUID() })

    throw new Error("InstaBox could not remove the cloud computer. Try again.")
  }

  private async waitForOperation(provider: ManagedInstaBox, operationId: string) {
    const end = Date.now() + OPERATION_WAIT_MS

    do {
      const operation = await provider.operation(operationId)

      if (operation.state === "succeeded" || operation.state === "failed") return operation

      await scheduler.wait(1000)
    } while (Date.now() < end)

    throw new Error("InstaBox is still working. Try again in a moment.")
  }
}
