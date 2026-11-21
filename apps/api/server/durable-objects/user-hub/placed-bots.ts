import type { Bot, CreateBotInput } from "@vex/core/bots/schema"

/** What creating a bot on a chosen computer needs from the UserHub. */
interface PlacedBotHost {
  /** This user's RunnerHub. */
  runnerHub(): ReturnType<Env["RUNNER_HUB"]["getByName"]>
  createBot(input: CreateBotInput, runnerId: string | null): Promise<Bot>
}

/**
 * Creates a bot on the computer it was asked for: the cloud computer (set up when missing) or a
 * paired runner that supports its engine; with none, it runs in the cloud sandbox.
 */
export async function createPlacedBot(host: PlacedBotHost, input: CreateBotInput): Promise<Bot> {
  const computer = input.computer

  let runnerId: string | null = null

  if (computer) {
    const hub = host.runnerHub()

    if (computer.kind === "cloud") {
      runnerId = await hub.provisionManagedComputer()
    } else {
      const runners = await hub.listRunners()
      const selected = runners.find((runner) => runner.id === computer.runnerId)

      if (!selected || selected.outdated || !selected.engines.includes(computer.engineId)) {
        throw new Error("Choose a paired computer that supports this engine.")
      }

      runnerId = selected.id
    }
  }

  return host.createBot(input, runnerId)
}
