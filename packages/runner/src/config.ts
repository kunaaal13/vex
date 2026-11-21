import { z } from "zod"

/** Hosts a development hub may be reached on over plain HTTP. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

/**
 * Whether a runner may hold its bearer token and turns to `url`: HTTPS, or plain HTTP only to this
 * computer, for development. Pure.
 */
export function isRunnerOrigin(url: string): boolean {
  if (!URL.canParse(url)) return false

  const parsed = new URL(url)

  if (parsed.protocol === "https:") return true

  return parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)
}

/** A runner's pairing: where Vex is, and who this runner is there. */
export const RunnerConfig = z.object({
  url: z.string().refine(isRunnerOrigin, "Vex's address must use https (http only for localhost)"),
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

/** Vex's origin without a trailing slash, so paths join cleanly. */
export function normalizeOrigin(url: string): string {
  return url.replace(/\/+$/, "")
}
