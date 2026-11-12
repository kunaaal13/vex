import { z } from "zod"

/** A runner's pairing: where Kriya is, and who this runner is there. */
export const RunnerConfig = z.object({
  url: z.string(),
  userId: z.string(),
  runnerId: z.string(),
  secret: z.string(),
  name: z.string(),
})

/** A runner's pairing, parsed. */
export type RunnerConfig = z.infer<typeof RunnerConfig>

/** The `Authorization` header value a paired runner sends on every request and its socket. */
export function runnerAuthorization(config: RunnerConfig): string {
  return `Bearer ${config.userId}.${config.runnerId}.${config.secret}`
}

/** Kriya's origin without a trailing slash, so paths join cleanly. */
export function normalizeOrigin(url: string): string {
  return url.replace(/\/+$/, "")
}
