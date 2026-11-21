import type { PreviewViewInput, ViewPreview } from "@vex/core/attachments/html-view-schema"
import type { RestoreResult } from "@vex/core/engines/events"
import type { RunnerObsidianInput } from "@vex/core/plugins/obsidian"
import type {
  DirListing,
  GitResult,
  ListDirsInput,
  WorktreeRemoval,
} from "@vex/core/projects/schema"
import type {
  FromRunner,
  RunnerCapability,
  RunnerEngine,
  RunnerGitInput,
  RunnerRestoreInput,
  RunnerWorktreeRemoveInput,
  ToRunner,
} from "@vex/core/protocol/runner"
import { isNull } from "@vex/core/utils/guards"
import type { AcpModel } from "@vex/engines/acp-client"
import type { z } from "zod"

import { type RunnerRegistry, tooOld } from "./registry"

interface PendingReply<T> {
  runnerId: string
  expectedReply?: RunnerAnswer["type"]
  resolve: (value: T) => void
  reject: (error: Error) => void
}

interface RunnerReplySetup {
  requestId: string
  runnerId: string
  timeoutMs: number
  timeoutError: string
  sendError: string
  expectedReply?: RunnerAnswer["type"]
}

/** Owns reply, timeout, and synchronous send failure for one request. Never resends it. */
function runnerReply<T>(
  pending: Map<string, PendingReply<T>>,
  request: RunnerReplySetup,
  send: () => void,
): Promise<T> {
  const { requestId, runnerId, timeoutMs, timeoutError, sendError } = request

  return new Promise<T>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | undefined

    function retire() {
      clearTimeout(timeout)

      return pending.delete(requestId)
    }

    const reply: PendingReply<T> = {
      runnerId,
      resolve: (value) => {
        if (retire()) resolve(value)
      },
      reject: (error) => {
        if (retire()) reject(error)
      },
    }

    if (request.expectedReply) reply.expectedReply = request.expectedReply

    pending.set(requestId, reply)
    timeout = setTimeout(() => reply.reject(new Error(timeoutError)), timeoutMs)

    try {
      send()
    } catch {
      reply.reject(new Error(sendError))
    }
  })
}

/** How long a restore waits for the runner's answer. */
const RESTORE_ANSWER_MS = 60_000
const RESTORE_UNCONFIRMED =
  "The runner could not confirm the restore. Check the files before retrying."

/** How long a desktop app has to load and measure a view. */
const PREVIEW_ANSWER_MS = 30_000

/** How long a local runner has to evaluate one proposed action with auto-200m-2. */
const GUARD_ANSWER_MS = 3_000

/** How long a folder listing waits for the runner's answer. */
const LIST_ANSWER_MS = 15_000

/** How long a git action (a push, a pull request) waits for the runner's answer. */
const GIT_ANSWER_MS = 120_000

/** How long a vault action waits for the runner's bounded filesystem work. */
const OBSIDIAN_ANSWER_MS = 30_000

/** How long a machine has to answer a login-service uninstall before the hub gives up. */
const UNINSTALL_ANSWER_MS = 10_000

/** A dispatched uninstall may still complete after its caller stops waiting. */
class UninstallUnresolved extends Error {}

/** Recognizes a timeout whose dispatched uninstall may still finish. */
export function isUninstallUnresolved(cause: unknown): cause is UninstallUnresolved {
  return cause instanceof UninstallUnresolved
}

interface GuardReviewResult {
  ok: boolean
  pDeny?: number
  error?: string
}

interface PendingGuard {
  /** Only the runner the review was sent to may score it. */
  runnerId: string
  resolve: (result: GuardReviewResult) => void
}

/** A runner's answer to one of the hub's requests (folder listings, git actions). */
type RunnerAnswer = Extract<FromRunner, { type: "dirs.listed" | "worktree.removed" | "git.result" }>

interface RunnerOperation {
  capability: RunnerCapability
  doing: string
  expectedReply: RunnerAnswer["type"]
  timeoutMs?: number
  unconfirmed?: string
}

interface PendingUninstall {
  /** Only the runner this was sent to may confirm it, and only with the same request id. */
  runnerId: string
  resolve: () => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

interface PendingObsidian {
  /** Only the runner this was sent to may answer, and only with the same request id. */
  runnerId: string
  resolve: (output: string) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

/** Correlates non-turn requests with runner replies and enforces capability and timeout policy. */
export class RunnerRequests {
  private readonly modelRequests = new Map<string, PendingReply<AcpModel[]>>()
  /** Restores sent to a runner, waiting for its `files.restored`, by request id. */
  private readonly restoreRequests = new Map<string, PendingReply<RestoreResult>>()
  /** Views sent to a desktop app to check, waiting for its `view.previewed`, by request id. */
  private readonly previewRequests = new Map<string, PendingReply<ViewPreview>>()
  /** Local auto-200m-2 permission reviews waiting for `guard.reviewed`, by request id. */
  private readonly guardRequests = new Map<string, PendingGuard>()
  /** Other requests sent to a runner (folder listings), waiting for its answer, by request id. */
  private readonly requests = new Map<string, PendingReply<RunnerAnswer>>()
  /** Uninstalls waiting for `service.uninstalled`, by request id. */
  private readonly uninstalls = new Map<string, PendingUninstall>()
  /** Vault actions waiting for `obsidian.result`, by request id. */
  private readonly obsidianRequests = new Map<string, PendingObsidian>()

  constructor(
    private readonly registry: Pick<RunnerRegistry, "rows" | "capable" | "listRunners">,
    private readonly online: (runnerId: string) => boolean,
    private readonly send: (runnerId: string, message: ToRunner) => void,
    /** Whether a runner is executing a turn right now: such a runner never reviews actions. */
    private readonly busy: (runnerId: string) => boolean = () => false,
  ) {}

  /** Settles pending requests from parsed runner replies; `runnerId` is the replying socket's tag. */
  handle(message: FromRunner, runnerId?: string): void {
    switch (message.type) {
      case "models.result": {
        const request = this.modelRequests.get(message.requestId)

        if (!request || request.runnerId !== runnerId) break

        if (message.error) request.reject(new Error(message.error))
        else request.resolve(message.models)

        break
      }

      case "files.restored": {
        const request = this.restoreRequests.get(message.requestId)

        if (!request || request.runnerId !== runnerId) break

        if (message.result) request.resolve(message.result)
        else request.reject(new Error(message.error ?? "The runner could not restore the files"))

        break
      }

      case "view.previewed": {
        const request = this.previewRequests.get(message.requestId)

        if (!request || request.runnerId !== runnerId) break

        if (message.preview) request.resolve(message.preview)
        else request.reject(new Error(message.error ?? "The desktop app could not check the view"))

        break
      }

      case "guard.reviewed": {
        const request = this.guardRequests.get(message.requestId)

        if (!request || request.runnerId !== runnerId) break

        if (message.pDeny !== undefined) {
          request.resolve({ ok: true, pDeny: message.pDeny })
        } else {
          request.resolve({ ok: false, error: message.error ?? "Runner guard returned no score" })
        }

        break
      }

      case "dirs.listed":
      case "worktree.removed":
      case "git.result": {
        const request = this.requests.get(message.requestId)

        if (request?.runnerId === runnerId && request?.expectedReply === message.type) {
          request.resolve(message)
        }

        break
      }

      case "obsidian.result": {
        const request = this.obsidianRequests.get(message.requestId)

        // Another runner's socket cannot answer this request, even with the same request id.
        if (!request || request.runnerId !== runnerId) break

        this.obsidianRequests.delete(message.requestId)
        clearTimeout(request.timeout)

        if (message.error) request.reject(new Error(message.error))
        else request.resolve(message.output ?? "")

        break
      }

      case "service.uninstalled": {
        const request = this.uninstalls.get(message.requestId)

        // A confirmation from another socket, or without one, cannot answer this request.
        if (!request || request.runnerId !== runnerId) break

        this.uninstalls.delete(message.requestId)
        clearTimeout(request.timeout)

        if (message.error) request.reject(new Error(message.error))
        else request.resolve()

        break
      }
    }
  }

  /** The models an engine offers on a runner, asked of its CLI there. */
  listModels(runnerId: string, engineId: RunnerEngine): Promise<AcpModel[]> {
    const requestId = crypto.randomUUID()

    return runnerReply(
      this.modelRequests,
      {
        requestId,
        runnerId,
        timeoutMs: 30_000,
        timeoutError: "The runner did not answer",
        sendError: "Could not reach the runner to list models",
      },
      () => this.send(runnerId, { type: "models.list", requestId, engineId }),
    )
  }

  /**
   * Puts a bot's folder on a runner back to a checkpoint (DO RPC from the bot's BotAgent, which
   * refuses while a turn runs). Rejects when the runner is offline, too old, or cannot do it.
   */
  restoreFiles(input: RunnerRestoreInput): Promise<RestoreResult> {
    const { runnerId, folder, ref, project } = input
    const row = this.registry.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This bot's runner"

    if (!this.online(runnerId)) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.registry.capable(runnerId, "restore")) {
      return Promise.reject(new Error(tooOld(name, "revert files")))
    }

    if (project && !this.registry.capable(runnerId, "projects")) {
      return Promise.reject(new Error(tooOld(name, "revert files in projects")))
    }

    const requestId = crypto.randomUUID()

    const message: Extract<ToRunner, { type: "files.restore" }> = {
      type: "files.restore",
      requestId,
      folder,
      ref,
    }

    if (project) message.project = project

    return runnerReply(
      this.restoreRequests,
      {
        requestId,
        runnerId,
        timeoutMs: RESTORE_ANSWER_MS,
        timeoutError: RESTORE_UNCONFIRMED,
        sendError: RESTORE_UNCONFIRMED,
      },
      () => this.send(runnerId, message),
    )
  }

  /**
   * Asks one runner to remove its login service and waits for that machine's confirmation. Refuses
   * when the runner is gone, offline, or too old to uninstall.
   */
  uninstall(runnerId: string, requestId: string): Promise<void> {
    const row = this.registry.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This runner"

    if (!row) return Promise.reject(new Error("That runner was removed"))

    if (!this.online(runnerId)) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.registry.capable(runnerId, "uninstall-service")) {
      return Promise.reject(new Error(tooOld(name, "remove its login service")))
    }

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.uninstalls.delete(requestId)) {
          reject(
            new UninstallUnresolved(
              "The machine did not confirm the uninstall; its pairing is unchanged",
            ),
          )
        }
      }, UNINSTALL_ANSWER_MS)

      this.uninstalls.set(requestId, { runnerId, resolve, reject, timeout })

      try {
        this.send(runnerId, { type: "service.uninstall", requestId })
      } catch {
        this.uninstalls.delete(requestId)
        clearTimeout(timeout)
        reject(new Error("Could not reach the runner to uninstall its login service"))
      }
    })
  }

  /** An online desktop app that can check views before they are shown, if any. */
  private previewer(): string | null {
    return (
      this.registry
        .listRunners()
        .find((runner) => runner.online && this.registry.capable(runner.id, "preview"))?.id ?? null
    )
  }

  /** Whether a desktop app is online to check views (`html_preview` is offered only then). */
  canPreview(): boolean {
    return !isNull(this.previewer())
  }

  /**
   * An online runner that can score proposed actions locally, if any. A runner executing a turn is
   * passed over: the work under review may be running there and could sway its own score.
   */
  private guardRunner(): string | null {
    return (
      this.registry
        .listRunners()
        .find(
          (runner) =>
            runner.online && this.registry.capable(runner.id, "guard") && !this.busy(runner.id),
        )?.id ?? null
    )
  }

  /** Whether an online runner advertises the local `guard` capability. */
  canGuard(): boolean {
    return !isNull(this.guardRunner())
  }

  /**
   * Scores one formatted prompt on the runner that can, failing closed: an offline or slow runner
   * reads as no signal, never as an approval.
   */
  reviewWithGuard(prompt: string): Promise<GuardReviewResult> {
    const runnerId = this.guardRunner()

    if (isNull(runnerId)) {
      return Promise.resolve({ ok: false, error: "No online runner with auto-200m-2 guard" })
    }

    const requestId = crypto.randomUUID()

    return new Promise<GuardReviewResult>((resolve) => {
      let timeout: ReturnType<typeof setTimeout> | undefined

      const settle = (result: GuardReviewResult) => {
        clearTimeout(timeout)

        if (this.guardRequests.delete(requestId)) resolve(result)
      }

      this.guardRequests.set(requestId, { runnerId, resolve: settle })
      timeout = setTimeout(
        () => settle({ ok: false, error: "The runner did not answer in time" }),
        GUARD_ANSWER_MS,
      )

      try {
        this.send(runnerId, { type: "guard.review", requestId, prompt })
      } catch {
        settle({ ok: false, error: "Could not reach the runner for review" })
      }
    })
  }

  /**
   * Loads a bot's view in a hidden window of the user's desktop app and returns how it laid out
   * and what it logged. Rejects when no desktop app is online or it does not answer in time.
   */
  previewView(input: PreviewViewInput): Promise<ViewPreview> {
    const { html, appearance } = input
    const runnerId = this.previewer()

    if (isNull(runnerId)) return Promise.reject(new Error("No desktop app is open to check views"))

    const requestId = crypto.randomUUID()

    return runnerReply(
      this.previewRequests,
      {
        requestId,
        runnerId,
        timeoutMs: PREVIEW_ANSWER_MS,
        timeoutError: "The desktop app did not finish checking the view in time",
        sendError: "Could not reach the desktop app to check the view",
      },
      () => this.send(runnerId, { type: "view.preview", requestId, html, appearance }),
    )
  }

  /**
   * A folder on a runner and its child folders (DO RPC from the UserHub), for adding a project:
   * the home folder when no path is given. The runner refuses anything outside the home.
   */
  async listDirs(input: z.output<typeof ListDirsInput>): Promise<DirListing> {
    const { runnerId, path } = input

    const answer = await this.request(
      runnerId,
      { capability: "projects", doing: "browse its folders", expectedReply: "dirs.listed" },
      (requestId) => ({ type: "dirs.list", requestId, path }),
    )

    if (answer.type !== "dirs.listed" || !answer.listing) {
      throw new Error(answer.error ?? "The runner could not list that folder")
    }

    return answer.listing
  }

  /**
   * Removes a worktree chat's worktree on its runner (DO RPC from the chat's BotAgent), and its
   * branch when asked and git calls it merged. The runner refuses while a turn works in it.
   */
  async removeWorktree(input: RunnerWorktreeRemoveInput): Promise<WorktreeRemoval> {
    const { runnerId, project, deleteBranch } = input

    const answer = await this.request(
      runnerId,
      {
        capability: "worktrees",
        doing: "remove worktrees",
        expectedReply: "worktree.removed",
        timeoutMs: RESTORE_ANSWER_MS,
        unconfirmed: "The runner could not confirm removal. Check the worktree before retrying.",
      },
      (requestId) => ({ type: "worktree.remove", requestId, project, deleteBranch }),
    )

    if (answer.type !== "worktree.removed" || !answer.removed) {
      throw new Error(answer.error ?? "The runner could not remove the worktree")
    }

    return answer.removed
  }

  /**
   * Runs one git action the user clicked in a project chat's folder on its runner (DO RPC from the
   * chat's BotAgent): status, commit, push or a pull request.
   */
  async runGit(input: RunnerGitInput): Promise<GitResult> {
    const { runnerId, project, action } = input
    const operation: RunnerOperation = {
      capability: "git",
      doing: "run git actions",
      expectedReply: "git.result",
      timeoutMs: GIT_ANSWER_MS,
    }

    if (action.kind !== "status") {
      operation.unconfirmed =
        "The runner could not confirm the git action. Check the repository before retrying."
    }

    const answer = await this.request(runnerId, operation, (requestId) => ({
      type: "git.run",
      requestId,
      project,
      action,
    }))

    if (answer.type !== "git.result" || !answer.result) {
      throw new Error(answer.error ?? "The runner could not run that git action")
    }

    return answer.result
  }

  /**
   * Runs one scoped vault action on the named runner (DO RPC from the user's own hub) and returns
   * its bounded plain-text/JSON answer. Only that runner can answer, and only in time.
   */
  obsidian(input: RunnerObsidianInput): Promise<string> {
    const { runnerId, path, action } = input
    const row = this.registry.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This runner"

    if (!row) return Promise.reject(new Error("That runner was removed"))

    if (!this.online(runnerId)) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.registry.capable(runnerId, "obsidian")) {
      return Promise.reject(new Error(tooOld(name, "work with Obsidian notes")))
    }

    const requestId = crypto.randomUUID()

    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.obsidianRequests.delete(requestId)) {
          const changed =
            action.kind === "create" || action.kind === "replace" || action.kind === "move"
          const detail = changed
            ? " The vault may have changed. Check the files before retrying."
            : ""

          reject(new Error(`${name} did not answer the Obsidian request.${detail}`))
        }
      }, OBSIDIAN_ANSWER_MS)

      this.obsidianRequests.set(requestId, { runnerId, resolve, reject, timeout })

      try {
        this.send(runnerId, { type: "obsidian.call", requestId, path, action })
      } catch {
        this.obsidianRequests.delete(requestId)
        clearTimeout(timeout)
        reject(new Error("Could not reach the runner to work with Obsidian notes"))
      }
    })
  }

  /**
   * Sends a runner one request and waits for its answer. Rejects when the runner is offline, lacks
   * the capability, or does not answer before the deadline. An unconfirmed write is not retried.
   */
  private request(
    runnerId: string,
    operation: RunnerOperation,
    message: (requestId: string) => ToRunner,
  ): Promise<RunnerAnswer> {
    const { capability, doing, expectedReply, timeoutMs = LIST_ANSWER_MS, unconfirmed } = operation
    const row = this.registry.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This runner"

    if (!row) return Promise.reject(new Error("That runner was removed"))

    if (!this.online(runnerId)) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.registry.capable(runnerId, capability))
      return Promise.reject(new Error(tooOld(name, doing)))

    const requestId = crypto.randomUUID()

    return runnerReply(
      this.requests,
      {
        requestId,
        runnerId,
        expectedReply,
        timeoutMs,
        timeoutError: unconfirmed ?? `${name} did not answer`,
        sendError: unconfirmed ?? `Could not reach the runner to ${doing}`,
      },
      () => this.send(runnerId, message(requestId)),
    )
  }
}
