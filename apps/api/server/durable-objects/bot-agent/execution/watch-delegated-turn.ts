import { isStuck } from "@vex/core/tools/delegation"

type WatchOutcome = "finished" | "stalled" | "stop_unconfirmed"

interface WatchDependencies {
  sample(): { lastActivity: number; waitingOnUser: boolean; remote: boolean } | null
  stop(): Promise<boolean>
  every(check: () => void): () => void
}

/** Watches a delegated turn without relying on a UI or outbound service. */
export async function watchDelegatedTurn(
  run: () => Promise<void>,
  watch: WatchDependencies,
): Promise<WatchOutcome> {
  let attempt: { remote: boolean; accepted: Promise<boolean> } | undefined

  const endWatch = watch.every(() => {
    if (attempt) return

    const turn = watch.sample()

    if (turn && isStuck(turn, Date.now())) {
      attempt = { remote: turn.remote, accepted: watch.stop().catch(() => false) }
    }
  })

  try {
    await run()
  } finally {
    endWatch()
  }

  if (!attempt) return "finished"

  // Local settlement ends in-process work. For a remote CLI it may only mean the bridge lost
  // contact; the Stop RPC acknowledges intent, not remote process termination.
  if (attempt.remote) return "stop_unconfirmed"

  return (await attempt.accepted) ? "stalled" : "stop_unconfirmed"
}
