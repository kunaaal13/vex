import type { AcpCredentials } from "@vex/core/engines/acp-profiles"
import { engineById } from "@vex/core/engines/catalog"
import { isUndefined } from "@vex/core/utils/guards"
import type { AcpBridge } from "@vex/engines/acp-client"
import { getAgentByName } from "agents"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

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
    (engineId, login, previousHash) => this.resealLogin(engineId, login, previousHash),
  )

  /** Whether this Worker has a CLI image configured, without starting the container. */
  hasCliBackend(): boolean {
    return Boolean(this.ctx.container?.images.sandbox)
  }

  /** Starts the container and reports the installed engines. */
  check(): Promise<SandboxCheck> {
    return this.container.check()
  }

  /** Refuses an older caller that cannot acknowledge a completed handoff. */
  startLogin(_engineId: string): never {
    throw new Error("Sign-in is updating. Try again in a moment.")
  }

  /** Starts or resumes a device sign-in bound to the hub's current credential revision. */
  startDeviceLogin(revision: number) {
    const parsed = z.number().int().nonnegative().parse(revision)

    return this.login.startLogin("codex", parsed)
  }

  /** Completes a paste-back sign-in without retaining its credentials. */
  submitLoginCode(code: string) {
    return this.login.submitLoginCode(code)
  }

  /** Refuses destructive reads from an older hub during a version change. */
  collectLogin() {
    return {
      status: { state: "failed", error: "Sign-in is updating. Try again." },
      loginFile: null,
    }
  }

  /** Reads a completed device sign-in for the hub to accept. */
  collectDeviceLogin() {
    return this.login.collectLogin()
  }

  /** Clears temporary device sign-in contents only after the hub's decision. */
  finishLogin(attemptId: string) {
    const parsed = z.uuid().parse(attemptId)

    return this.login.finishLogin(parsed)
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
   * Saves a login a CLI rewrote back to the user's vault. Claude's refresh token changes each time
   * it is used, so a refresh that is not saved leaves the vault with a dead login hours later. The
   * execution calls it after every CLI process that rewrote its login: turns, failed turns and
   * model listings.
   */
  private async resealLogin(
    engineId: string,
    login: string,
    previousHash: string,
  ): Promise<boolean> {
    const userId = this.ctx.id.name
    const provider = engineById(engineId)?.keyProvider

    if (isUndefined(userId) || (provider !== "codex-auth" && provider !== "claude-auth"))
      return false

    const hub = await getAgentByName(this.env.USER_HUB, userId)

    return hub.resealLoginIfCurrent({ provider, key: login }, previousHash)
  }
}
