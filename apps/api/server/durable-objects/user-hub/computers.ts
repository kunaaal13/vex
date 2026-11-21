import { RunnerIdInput } from "@vex/core/protocol/runner"

import type { HubAccount } from "./account"

/** What changing the account's computers needs from the UserHub. */
interface HubComputersHost {
  storage: DurableObjectStorage
  /** This user's RunnerHub. */
  runnerHub(): ReturnType<Env["RUNNER_HUB"]["getByName"]>
  /** Moves every bot that ran on `runnerId` back to the cloud sandbox. */
  clearBotRunner(runnerId: string): void
  account: Pick<HubAccount, "deleteRunner" | "listRunners" | "uninstallRunner">
}

/**
 * One change to the account's computers at a time: setting up or removing the cloud computer,
 * forgetting or uninstalling a runner. A removal is written down before it starts, so one cut off
 * by a restart is finished before the next change runs.
 */
export class HubComputers {
  private changing = false

  constructor(private readonly host: HubComputersHost) {}

  /**
   * Runs `change` on `target` (`managed` or `runner:<id>`), refusing while another change runs.
   * `removal` names the removal it is, kept until it is done.
   */
  async change<T>(change: () => Promise<T>, target: string, removal?: string): Promise<T> {
    if (this.changing) throw new Error("Your computer is already being updated.")

    this.changing = true

    try {
      let key = `computer-removal:${target}`

      if (target.startsWith("runner:")) {
        const runnerId = target.slice("runner:".length)
        const managed = await this.host.runnerHub().ownsManagedComputer(runnerId)

        if (managed && removal) throw new Error("Remove this computer from its cloud settings.")

        if (managed) key = "computer-removal:managed"
      }

      const pending = await this.host.storage.get<string>(key)

      if (pending && pending !== removal) {
        const replacingUninstall =
          pending.startsWith("uninstall:") &&
          (removal?.startsWith(`uninstall:${target.slice("runner:".length)}:`) ||
            removal === `delete:${target.slice("runner:".length)}`)

        if (!replacingUninstall) {
          await this.resumeRemoval(pending)
          await this.host.storage.delete(key)
        }
      }

      if (removal) await this.host.storage.put(key, removal)

      const result = await change()

      if (removal) await this.host.storage.delete(key)

      return result
    } finally {
      this.changing = false
    }
  }

  /** Completes a confirmed runner uninstall delivered by the runner hub's durable retry. */
  async finishRunnerUninstall(input: {
    runnerId: string
    requestId: string
    removed: boolean
  }): Promise<void> {
    const { runnerId, requestId, removed } = input

    if (this.changing) throw new Error("Your computer is already being updated.")

    this.changing = true

    try {
      if (removed) this.host.clearBotRunner(runnerId)

      const key = `computer-removal:runner:${runnerId}`
      const pending = await this.host.storage.get<string>(key)

      if (
        pending === `uninstall:${runnerId}:${requestId}` ||
        (removed && pending?.startsWith(`uninstall:${runnerId}:`))
      ) {
        await this.host.storage.delete(key)
      }
    } finally {
      this.changing = false
    }
  }

  /** Removes the cloud computer; false while its setup is still incomplete. */
  async removeCloudComputer(): Promise<boolean> {
    const hub = this.host.runnerHub()
    const removal = await hub.removeManagedComputer()

    if (!removal) return true

    if (removal.state === "setup-incomplete") return false

    const { runnerId } = removal

    this.host.clearBotRunner(runnerId)
    await hub.finishManagedComputerRemoval(runnerId)

    return true
  }

  private async resumeRemoval(removal: string): Promise<void> {
    if (removal === "managed") {
      await this.removeCloudComputer()

      return
    }

    const separator = removal.indexOf(":")
    const action = removal.slice(0, separator)
    const value = removal.slice(separator + 1)
    const last = value.lastIndexOf(":")
    const input = RunnerIdInput.parse({
      runnerId: action === "uninstall" ? value.slice(0, last) : value,
    })

    if (action === "delete") return this.host.account.deleteRunner(input)

    if (action === "uninstall") {
      const runners = await this.host.account.listRunners()

      if (runners.some((runner) => runner.id === input.runnerId)) {
        throw new Error("Retry the computer uninstall or remove the computer in Settings.")
      }

      await this.host.account.uninstallRunner(input, value.slice(last + 1))

      return
    }

    throw new Error("Could not resume the computer removal.")
  }
}
