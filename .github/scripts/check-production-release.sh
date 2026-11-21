#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '::error::%s\n' "$*" >&2
  exit 1
}

[[ "$GITHUB_REF" == refs/heads/main ]] || fail 'Production releases must come from main.'
[[ "${GITHUB_RUN_ATTEMPT:-}" == 1 ]] || fail 'Start a new workflow run for a production release.'

repo="repos/$GITHUB_REPOSITORY"
branch=$(gh api "$repo/branches/main") || fail 'Could not verify main.'
main_sha=$(jq -er '.commit.sha | strings | select(test("^[0-9a-f]{40}$"))' <<<"$branch") ||
  fail 'Could not read the commit at main.'
if [[ "$main_sha" != "$GITHUB_SHA" ]]; then
  printf '%s\n' 'A newer commit is on main. Skipping this release.'
  exit 0
fi
jq -e '.protected == true' <<<"$branch" >/dev/null || fail 'Protect main before enabling production deploys.'

[[ -n "${VEX_RELEASE_POLICY_TOKEN:-}" ]] || fail 'Set the read-only branch policy token.'
protection=$(GH_TOKEN="$VEX_RELEASE_POLICY_TOKEN" gh api "$repo/branches/main/protection") ||
  fail 'Could not verify required checks and pull request reviews on main.'

# GitHub Actions is the issuer of the required verify check on github.com.
jq -e '
  .enforce_admins.enabled == true and
  .allow_force_pushes.enabled == false and
  .allow_deletions.enabled == false and
  .required_status_checks.strict == true and
  any(.required_status_checks.checks[]?; .context == "verify" and .app_id == 15368) and
  (.required_pull_request_reviews |
    (.required_approving_review_count | type == "number" and . >= 1) and
    .dismiss_stale_reviews == true and
    (.bypass_pull_request_allowances // {} |
      [(.users // []), (.teams // []), (.apps // [])] == [[], [], []]))
' <<<"$protection" >/dev/null || fail 'Require current PR approvals and the GitHub Actions verify check on main, including for administrators.'

production=$(gh api "$repo/environments/production") || fail 'Set up the production environment before enabling deploys.'
jq -e '.deployment_branch_policy.custom_branch_policies == true' <<<"$production" >/dev/null ||
  fail 'Set production deployment branches to selected branches and tags.'
jq -e '
  any(.protection_rules[]?;
    .type == "required_reviewers" and
    .prevent_self_review == true and
    (.reviewers | type == "array" and length > 0))
' <<<"$production" >/dev/null || fail 'Require a separate reviewer for the production environment.'

policies=$(gh api --paginate --slurp -H 'X-GitHub-Api-Version: 2026-03-10' "$repo/environments/production/deployment-branch-policies") ||
  fail 'Could not verify the production deployment branch policy.'
jq -e '[.[] | .branch_policies[] | {name, type}] == [{name: "main", type: "branch"}]' <<<"$policies" >/dev/null ||
  fail 'Allow only the main branch to deploy to production.'

environment_id=$(jq -er '.id | numbers | select(. > 0)' <<<"$production") ||
  fail 'Could not verify the production environment ID.'
if [[ -n "${EXPECTED_ENVIRONMENT_ID:-}" && "$environment_id" != "$EXPECTED_ENVIRONMENT_ID" ]]; then
  fail 'The production environment changed after verification. Start a new release.'
fi

if [[ -n "${EXPECTED_ENVIRONMENT_ID:-}" ]]; then
  [[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_ACTOR_ID:-}" =~ ^[0-9]+$ ]] ||
    fail 'Could not identify this workflow run and its initiator.'
  approvals=$(gh api "$repo/actions/runs/$GITHUB_RUN_ID/approvals") ||
    fail 'Could not verify production approval for this run.'
  jq -e --argjson id "$environment_id" --arg actor "$GITHUB_ACTOR_ID" '
    any(.[]?;
      .state == "approved" and
      (.user.id | type == "number" and tostring != $actor) and
      any(.environments[]?; .id == $id))
  ' <<<"$approvals" >/dev/null || fail 'This release needs recorded approval from a separate reviewer.'
fi

printf 'environment_id=%s\n' "$environment_id" >>"$GITHUB_OUTPUT"
