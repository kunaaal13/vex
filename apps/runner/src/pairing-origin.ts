import type { RunnerConfig } from "@vex/runner/config"

/** The origin Vex's runner registry was served from before it moved to its app domain. */
const PREVIOUS_ORIGIN = "https://vex-api.kartik-9f9.workers.dev"

/** Vex's app origin, which serves the same runner registry as {@link PREVIOUS_ORIGIN}. */
const APP_ORIGIN = "https://app.tryvex.cc"

/**
 * The origin to keep using when the runner is asked to talk to `origin`: the paired one, or the
 * app origin when the pairing still names the server's previous address. Throws for any other
 * server, since this pairing's secret belongs to the one it was made with. Pure.
 */
export function checkPairedOrigin(config: RunnerConfig, origin: string): string {
  const current = new URL(config.url).origin

  if (current === origin) return current

  // Both hosts served the same runner registry before Vex moved to its app domain.
  if (current === PREVIOUS_ORIGIN && origin === APP_ORIGIN) return origin

  throw new Error("This computer is paired with another Vex server. Use --repair to pair again.")
}

/**
 * The saved pairing for a run against `url` (the saved one when absent), saved again under the
 * new origin when {@link checkPairedOrigin} moves it.
 */
export function pairingForOrigin(
  url: string | undefined,
  read: () => RunnerConfig,
  save: (config: RunnerConfig) => void,
): RunnerConfig {
  const config = read()

  if (!url) return config

  const origin = checkPairedOrigin(config, new URL(url).origin)

  if (origin === new URL(config.url).origin) return config

  const updated = { ...config, url: origin }

  save(updated)

  return updated
}
