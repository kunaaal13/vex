import type { AcpCredentials } from "@vex/core/engines/acp-profiles"
import { engineById } from "@vex/core/engines/catalog"
import { isUndefined } from "@vex/core/utils/guards"
import type { AcpBridge } from "@vex/engines/acp-client"
import { getAgentByName } from "agents"
import { DurableObject } from "cloudflare:workers"

import { SandboxContainer } from "./sandbox/container"
import { sandboxDeliveries } from "./sandbox/deliveries"
import { RestoreFilesInput, SandboxExecution, type SandboxTurn } from "./sandbox/execution"
import { SandboxLogin } from "./sandbox/login"

/** Public turn contracts retained at the Durable Object entry point. */
export type { SandboxTurn, SandboxTurnResult } from "./sandbox/execution"

/** Installed engine versions and container availability. */
export interface SandboxCheck {
  running: boolean
  codex: string
  claude: string
}

/**
 * One per user (instance name = userId): owns that user's container, where the vendor agent CLIs
 * run. Reached only over DO RPC from the user's UserHub and BotAgents, never from a browser.
 */
export class Sandbox extends DurableObject<Env> {
  private readonly container = new SandboxContainer(this.ctx, this.env.BLOBS)
  private readonly login = new SandboxLogin(this.container, this.ctx.storage)
  private readonly execution = new SandboxExecution(
    this.container,
    sandboxDeliveries(this.ctx.storage),
    (engineId, files) => this.resealLogins(engineId, files),
  )

  /** Whether this Worker has a CLI image configured, without starting the container. */
  hasCliBackend(): boolean {
    return Boolean(this.ctx.container?.images.sandbox)
  }

  /** Starts the container and reports the installed engines. */
  check(): Promise<SandboxCheck> {
    return this.container.check()
  }

  /** Starts or resumes the vendor's sign-in flow. */
  startLogin(engineId: string) {
    return this.login.startLogin(engineId)
  }

  /** Completes a paste-back sign-in without retaining its credentials. */
  submitLoginCode(code: string) {
    return this.login.submitLoginCode(code)
  }

  /** Collects completed credentials once for the hub to seal. */
  collectLogin() {
    return this.login.collectLogin()
  }

  /** Executes a bounded watch command without credentials. */
  runCommand(command: string, cwd: string) {
    return this.container.runCommand(command, cwd)
  }

  /** Lists models without racing a running turn's credential refresh. */
  listModels(engineId: string, credentials: AcpCredentials) {
    return this.execution.listModels(engineId, credentials)
  }

  /** Cancels a turn, including one still preparing its workspace. */
  stopTurn(stopKey: string): void {
    this.execution.stopTurn(stopKey)
  }

  /** Steers an active CLI turn when supported. */
  steerTurn(stopKey: string, text: string) {
    return this.execution.steerTurn(stopKey, text)
  }

  /** Restores files while preserving an undo checkpoint. */
  restoreFiles(input: RestoreFilesInput) {
    const parsed = RestoreFilesInput.parse(input)

    return this.execution.restoreFiles(parsed)
  }

  /** Executes a CLI turn with its cancellation and cleanup lifecycle. */
  runAcpTurn(turn: SandboxTurn, bridge: AcpBridge) {
    return this.execution.runAcpTurn(turn, bridge)
  }

  /**
   * Saves logins a CLI rewrote back to the user's vault. Claude's refresh token changes each time it
   * is used, so a refresh that is not saved leaves the vault with a dead login hours later. Runs
   * after every CLI process: turns, failed turns and model listings.
   */
  private async resealLogins(
    engineId: string,
    files: readonly { path: string; content: string; login?: true }[],
  ): Promise<void> {
    const userId = this.ctx.id.name
    const provider = engineById(engineId)?.keyProvider

    if (isUndefined(userId) || (provider !== "codex-auth" && provider !== "claude-auth")) return

    for (const file of files.filter((entry) => entry.login)) {
      const content = await this.container.run(["cat", file.path]).catch(() => null)

      if (content?.trim() && content.trim() !== file.content.trim()) {
        const hub = await getAgentByName(this.env.USER_HUB, userId)

        await hub.resealLogin({ provider, key: content })
      }
    }
  }
}
