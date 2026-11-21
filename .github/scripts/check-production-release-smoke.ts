import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const head = "a".repeat(40)
const branch = { commit: { sha: head }, protected: true }
const reviews = {
  required_approving_review_count: 1,
  dismiss_stale_reviews: true,
  bypass_pull_request_allowances: { users: [], teams: [], apps: [] },
}
const protection = {
  enforce_admins: { enabled: true },
  allow_force_pushes: { enabled: false },
  allow_deletions: { enabled: false },
  required_status_checks: { strict: true, checks: [{ context: "verify", app_id: 15368 }] },
  required_pull_request_reviews: reviews,
}
const environment = {
  id: 42,
  deployment_branch_policy: { custom_branch_policies: true },
  protection_rules: [
    { type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User" }] },
  ],
}
const policies = [{ branch_policies: [{ name: "main", type: "branch" }] }]
const approvals = [{ state: "approved", user: { id: 2 }, environments: [{ id: 42 }] }]
const directory = await mkdtemp(join(tmpdir(), "vex-release-policy-"))
const output = join(directory, "output")

try {
  const gh = join(directory, "gh")

  await writeFile(
    gh,
    `#!/bin/bash
set -eu
case "${"$"}*" in
  */branches/main/protection)
    [[ "$GH_TOKEN" == "local-policy-fixture" ]]
    printf '%s' "$FIXTURE_PROTECTION"
    ;;
  */branches/main) printf '%s' "$FIXTURE_BRANCH" ;;
  */environments/production/deployment-branch-policies) printf '%s' "$FIXTURE_POLICIES" ;;
  */environments/production) printf '%s' "$FIXTURE_ENVIRONMENT" ;;
  */actions/runs/123/approvals) printf '%s' "$FIXTURE_APPROVALS" ;;
  *) exit 1 ;;
esac
`,
  )
  await chmod(gh, 0o700)

  const defaults = {
    PATH: `${directory}:${process.env.PATH ?? ""}`,
    GH_TOKEN: "local-workflow-fixture",
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "fixture/repository",
    GITHUB_SHA: head,
    GITHUB_RUN_ID: "123",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_ACTOR_ID: "1",
    GITHUB_OUTPUT: output,
    VEX_RELEASE_POLICY_TOKEN: "local-policy-fixture",
    FIXTURE_BRANCH: JSON.stringify(branch),
    FIXTURE_PROTECTION: JSON.stringify(protection),
    FIXTURE_ENVIRONMENT: JSON.stringify(environment),
    FIXTURE_POLICIES: JSON.stringify(policies),
    FIXTURE_APPROVALS: JSON.stringify(approvals),
  }
  const script = join(import.meta.dir, "check-production-release.sh")

  async function verify(
    label: string,
    overrides: Partial<typeof defaults> & { EXPECTED_ENVIRONMENT_ID?: string },
    expected: "permit" | "deny" | "skip",
  ) {
    await writeFile(output, "")

    const result = Bun.spawnSync(["bash", script], {
      env: { ...defaults, ...overrides },
      stdout: "pipe",
      stderr: "pipe",
    })

    assert.equal(result.exitCode, expected === "deny" ? 1 : 0, label)
    assert.equal(
      await readFile(output, "utf8"),
      expected === "permit" ? "environment_id=42\n" : "",
      label,
    )
    console.log(`PASS release policy: ${label}`)
  }

  await verify("current protected commit", {}, "permit")
  await verify("unchanged production environment", { EXPECTED_ENVIRONMENT_ID: "42" }, "permit")
  await verify("stale commit", { GITHUB_SHA: "b".repeat(40) }, "skip")
  await verify("wrong ref", { GITHUB_REF: "refs/heads/topic" }, "deny")
  await verify("rerun without a new approval record", { GITHUB_RUN_ATTEMPT: "2" }, "deny")
  await verify(
    "unprotected main",
    { FIXTURE_BRANCH: JSON.stringify({ ...branch, protected: false }) },
    "deny",
  )
  await verify("missing policy credentials", { VEX_RELEASE_POLICY_TOKEN: "" }, "deny")
  await verify(
    "check without the expected issuer",
    {
      FIXTURE_PROTECTION: JSON.stringify({
        ...protection,
        required_status_checks: { strict: true, checks: [{ context: "verify", app_id: null }] },
      }),
    },
    "deny",
  )
  await verify(
    "pull request bypass allowance",
    {
      FIXTURE_PROTECTION: JSON.stringify({
        ...protection,
        required_pull_request_reviews: {
          ...reviews,
          bypass_pull_request_allowances: {
            ...reviews.bypass_pull_request_allowances,
            apps: [{ id: 1 }],
          },
        },
      }),
    },
    "deny",
  )
  await verify(
    "no production reviewers",
    { FIXTURE_ENVIRONMENT: JSON.stringify({ ...environment, protection_rules: [] }) },
    "deny",
  )
  await verify(
    "extra deployment branch",
    {
      FIXTURE_POLICIES: JSON.stringify([
        { branch_policies: [...policies[0].branch_policies, { name: "extra", type: "branch" }] },
      ]),
    },
    "deny",
  )
  await verify("replaced production environment", { EXPECTED_ENVIRONMENT_ID: "41" }, "deny")
  await verify(
    "missing approval record",
    { EXPECTED_ENVIRONMENT_ID: "42", FIXTURE_APPROVALS: "[]" },
    "deny",
  )
  await verify(
    "self-approval does not authorize a release",
    {
      EXPECTED_ENVIRONMENT_ID: "42",
      FIXTURE_APPROVALS: JSON.stringify([{ ...approvals[0], user: { id: 1 } }]),
    },
    "deny",
  )
} finally {
  await rm(directory, { recursive: true, force: true })
}
