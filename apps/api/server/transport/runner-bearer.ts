/** A paired runner's own credential: `Bearer <userId>.<runnerId>.<secret>`. */
export interface RunnerCredential {
  kind: "runner"
  userId: string
  runnerId: string
  secret: string
}

/** A single CI job's token: `Bearer vci_<jobId>.<secret>`, good for that job only. */
export interface CiJobCredential {
  kind: "ci-job"
  jobId: string
  token: string
}

const RUNNER = /^Bearer\s+([^.\s]{1,128})\.([^.\s]{1,128})\.([^.\s]{1,256})$/i
const CI_JOB = /^Bearer\s+(vci_([0-9a-f-]{36})\.[A-Za-z0-9_-]{43})$/i

/**
 * Reads the credential a runner presents in `Authorization`, the one parser for every runner
 * route. It checks the form only; the hub or the CI store verifies the secret.
 */
export function parseRunnerBearer(
  header: string | null | undefined,
): RunnerCredential | CiJobCredential | null {
  const value = header ?? ""
  const job = CI_JOB.exec(value)

  if (job?.[1] && job[2]) return { kind: "ci-job", jobId: job[2], token: job[1] }

  const runner = RUNNER.exec(value)
  const [, userId, runnerId, secret] = runner ?? []

  if (!userId || !runnerId || !secret) return null

  return { kind: "runner", userId, runnerId, secret }
}
