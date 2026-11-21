import { isNull } from "@vex/core/utils/guards"

/** How long one isolate trusts its answer: the image only changes with a deploy, which starts new isolates. */
const CLI_BACKEND_TTL_MS = 5 * 60_000

/** The one Sandbox that answers for the whole Worker. */
type CliBackendProbe = () => Promise<boolean>

let known: { available: boolean; at: number } | null = null

/**
 * Whether this Worker has a cloud CLI image configured. The answer is deployment configuration,
 * so each isolate asks the shared Sandbox once per TTL instead of on every session read; a failed
 * read answers false and is not remembered.
 */
export async function cloudCliConfigured(
  probe: CliBackendProbe,
  now = Date.now(),
): Promise<boolean> {
  if (known && now - known.at < CLI_BACKEND_TTL_MS) return known.available

  const available = await probe().catch(() => null)

  if (isNull(available)) return false

  known = { available, at: now }

  return available
}

/** Forgets the cached answer; for tests. */
export function forgetCloudCli(): void {
  known = null
}
