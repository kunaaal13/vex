import { execFileSync } from "node:child_process"
import { hostname } from "node:os"

import type { DesktopRunnerStatus } from "@vex/core/protocol/desktop"
import { errorMessage } from "@vex/core/utils/errors"
import type { AdapterLauncher } from "@vex/runner/adapter"
import type { RunnerConfig } from "@vex/runner/config"
import { createGuard } from "@vex/runner/guard"
import { createHttpGuardRuntime } from "@vex/runner/guard-http"
import type { RunnerLog } from "@vex/runner/log"
import { pairRunner } from "@vex/runner/pair"
import {
  type RunnerHandle,
  type RunnerStatus,
  type RunnerTurnSummary,
  startRunner,
} from "@vex/runner/runner"
import { powerSaveBlocker } from "electron"

import { clearPairing, readPairing, savePairing } from "../credentials/pairing-store"
import { previewView } from "../window/preview"

/** Shown after Vex removed this computer's runner, until it is paired again. */
const REMOVED_NOTICE = "This computer was removed in Settings → Computers. Pair it again to use it."

/** What the host needs from the app around it. */
export interface RunnerHostOptions {
  /** Vex's origin; the runner pairs and connects only there. */
  appUrl: string
  /** The folder bots work in. */
  root: string
  version: string
  launch: AdapterLauncher
  log: RunnerLog
  /** Called after a pairing from Settings succeeds. */
  onPaired?: () => void
}

/**
 * This computer's name in Settings → Computers: macOS's Computer Name ("Sam's MacBook Pro"), else
 * the host name without its domain.
 */
function computerName(): string {
  if (process.platform === "darwin") {
    try {
      const name = execFileSync("scutil", ["--get", "ComputerName"], { encoding: "utf8" }).trim()

      if (name) return name
    } catch {
      // No Computer Name set: fall back to the host name.
    }
  }

  return hostname().split(".")[0] || "This computer"
}

/**
 * Owns the desktop app's built-in runner: its saved pairing, starting and stopping it, and the
 * status the window shows. Keeps the computer awake while a turn is running.
 */
export class RunnerHost {
  private startupPending = true
  private stopped = false
  private pairingGeneration = 0
  private config: RunnerConfig | null = null
  private runner: RunnerHandle | null = null
  private stoppingRunner: Promise<void> | null = null
  private runnerStatus: RunnerStatus = { online: false, activeTurns: 0, turns: [] }
  private notice: string | null = null
  private blocker: number | null = null
  private readonly listeners = new Set<(status: DesktopRunnerStatus) => void>()

  constructor(private readonly options: RunnerHostOptions) {}

  /** Starts the runner if this computer was paired with the same Vex before. */
  start(): void {
    if (!this.startupPending) return

    this.startupPending = false
    const saved = readPairing(this.options.log)

    // A pairing made against another Vex (the app was pointed elsewhere) stays unused.
    if (!saved || saved.url !== this.options.appUrl) return

    this.run(saved)
  }

  /** The runner's state for the page. */
  status(): DesktopRunnerStatus {
    const state = this.stateName()

    return {
      state,
      runnerId: this.config?.runnerId ?? null,
      name: this.config?.name ?? null,
      activeTurns: this.runnerStatus.activeTurns,
      notice: this.notice,
    }
  }

  /** The turns running now, so the quit question can say what quitting would interrupt. */
  runningTurns(): readonly RunnerTurnSummary[] {
    return this.runnerStatus.turns
  }

  /** Calls `listener` on every status change; returns the unsubscribe. */
  onStatus(listener: (status: DesktopRunnerStatus) => void): () => void {
    this.listeners.add(listener)

    return () => this.listeners.delete(listener)
  }

  /** Pairs this computer with a one-time token from Settings and starts the runner. */
  async pair(pairToken: string): Promise<DesktopRunnerStatus> {
    if (this.stopped) throw new Error("Vex is quitting.")

    this.startupPending = false
    const generation = ++this.pairingGeneration

    await this.stopRunner()

    if (generation !== this.pairingGeneration) throw new Error("Pairing was canceled.")

    const config = await pairRunner({
      url: this.options.appUrl,
      pairToken,
      name: computerName(),
    })

    if (generation !== this.pairingGeneration) throw new Error("Pairing was canceled.")

    savePairing(config)
    this.notice = null
    this.run(config)
    this.options.onPaired?.()

    return this.status()
  }

  /** Stops the runner and forgets the pairing on this computer. */
  async unpair(): Promise<DesktopRunnerStatus> {
    this.startupPending = false
    this.pairingGeneration++
    await this.stopRunner()
    clearPairing()
    this.config = null
    this.report()

    return this.status()
  }

  /** Ends the runner and every CLI it started: for quitting the app. */
  async stop(): Promise<void> {
    this.startupPending = false
    this.stopped = true
    this.pairingGeneration++
    await this.stopRunner()
  }

  private stateName(): DesktopRunnerStatus["state"] {
    if (!this.runner) return "unpaired"

    return this.runnerStatus.online ? "online" : "connecting"
  }

  private run(config: RunnerConfig): void {
    this.config = config

    const options: Parameters<typeof startRunner>[0] = {
      config,
      root: this.options.root,
      version: this.options.version,
      launch: this.options.launch,
      log: this.options.log,
      preview: previewView,
      onStatus: (status) => {
        this.runnerStatus = status
        this.keepAwake(status.activeTurns > 0)
        this.report()
      },
      onRemoved: () => {
        // The pairing no longer works either way; a file that cannot be removed is only logged.
        try {
          clearPairing()
        } catch (cause) {
          this.options.log.error(
            `Could not forget the removed pairing: ${errorMessage(cause, "unknown error")}`,
          )
        }

        this.runner = null
        this.config = null
        this.notice = REMOVED_NOTICE
        this.report()
      },
    }

    const autoGuardUrl = process.env.VEX_AUTO_GUARD_URL?.trim()

    if (autoGuardUrl) {
      const runtime = createHttpGuardRuntime({
        url: autoGuardUrl,
        token: process.env.VEX_AUTO_GUARD_TOKEN?.trim(),
      })
      const guard = createGuard(runtime, { timeoutMs: 3_000 })

      options.guard = (prompt) => guard.review(prompt)
    }

    this.runner = startRunner(options)
    this.report()
  }

  private async stopRunner(): Promise<void> {
    if (this.stoppingRunner) return this.stoppingRunner

    const runner = this.runner

    this.runner = null

    if (runner) {
      const stopping = runner.stop()

      this.stoppingRunner = stopping

      try {
        await stopping
      } finally {
        this.stoppingRunner = null
      }
    }

    this.runnerStatus = { online: false, activeTurns: 0, turns: [] }
    this.keepAwake(false)
  }

  /** Holds off idle sleep while a turn runs, so an unattended reply is not cut short. */
  private keepAwake(awake: boolean): void {
    if (awake && this.blocker === null) {
      this.blocker = powerSaveBlocker.start("prevent-app-suspension")

      return
    }

    if (!awake && this.blocker !== null) {
      powerSaveBlocker.stop(this.blocker)
      this.blocker = null
    }
  }

  private report(): void {
    const status = this.status()

    for (const listener of this.listeners) listener(status)
  }
}
