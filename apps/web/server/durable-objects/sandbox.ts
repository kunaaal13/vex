import { DurableObject } from "cloudflare:workers"

/** Stop an idle container after this long; the next turn starts it again. */
const IDLE_TIMEOUT_MS = 10 * 60_000

export interface SandboxCheck {
  running: boolean
  claude: string
}

/**
 * One per user (instance name = userId): owns that user's container, where the vendor agent CLIs
 * run. Reached only over DO RPC from the user's UserHub and BotAgents, never from a browser.
 */
export class Sandbox extends DurableObject<Env> {
  /** The container, started if needed. The CLIs need the internet to reach their vendors. */
  private async container(): Promise<Container> {
    const container = this.ctx.container

    if (!container) throw new Error("This Worker has no container binding")

    if (!container.running) {
      const image = container.images.sandbox

      if (!image)
        throw new Error("The sandbox image is not configured (wrangler containers.images.sandbox)")

      // standard-1: enough for one CLI agent at a time. The DO decides size, not wrangler config.
      container.start({ image, enableInternet: true, instance: "standard-1" })
    }

    await container.setInactivityTimeout(IDLE_TIMEOUT_MS)

    return container
  }

  /** Runs a short command and returns its stdout. */
  private async run(cmd: string[]): Promise<string> {
    const container = await this.container()
    const process = await container.exec(cmd, { stdout: "pipe", stderr: "combined" })
    const { exitCode, stdout } = await process.output()
    const text = new TextDecoder().decode(stdout).trim()

    if (exitCode !== 0)
      throw new Error(`${cmd.join(" ")} exited ${exitCode}: ${text.slice(0, 300)}`)

    return text
  }

  /** Starts the container if needed and reports the installed engines. */
  async check(): Promise<SandboxCheck> {
    const claude = await this.run(["claude", "--version"])

    return { running: this.ctx.container?.running ?? false, claude }
  }
}
