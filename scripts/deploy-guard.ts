/**
 * Refuses a production deploy from a workstation. The release workflow deploys after the verify
 * job, the production environment checks and the pending-migration gate; a laptop deploy skips all
 * of them. Set VEX_LOCAL_DEPLOY=1 for a deliberate break-glass deploy.
 */

/** The override that lets `bun run deploy` run outside the release workflow. */
export const LOCAL_DEPLOY_OVERRIDE = "VEX_LOCAL_DEPLOY"

/** Why a local deploy may not run with this environment, or null when the override is set. */
export function localDeployRefusal(env: Record<string, string | undefined>): string | null {
  if (env[LOCAL_DEPLOY_OVERRIDE] === "1") return null

  return [
    "deploy: production deploys run from the release workflow (.github/workflows/release.yml),",
    "which verifies the build, checks the production environment and refuses pending D1 migrations.",
    "Merge to main to release. For a break-glass deploy from this machine, run it again with",
    `${LOCAL_DEPLOY_OVERRIDE}=1 and check the migrations yourself first.`,
    "",
  ].join("\n")
}

if (import.meta.main) {
  const refusal = localDeployRefusal(process.env)

  if (refusal) {
    process.stderr.write(refusal)
    process.exit(1)
  }
}
