# GitHub automation

GitHub automation connects one GitHub repository to a Vex project. It posts advisory PR reviews and mirrors GitHub Actions runs in Project Settings.

## Install

1. Register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) with the deployment’s `/hooks/github/app` webhook, `/api/github/callback` callback and setup URLs, and a random webhook secret. Use user authorization during installation when available. The setup callback also supports a separate authorization step.
2. Grant repository Contents read, Pull requests write, Checks write, and Actions read. Subscribe to Pull request, Workflow run, Repository, Installation, and Installation repositories events.
3. Apply the GitHub automation migration to the core D1 database. Set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_WEBHOOK_SECRET` on the API Worker. Keep the OAuth secret, private key, and webhook secret in Worker secrets. Use a separate GitHub App for a different deployment.
4. As a GitHub repository admin, connect the repository from a Vex project in the web app. Add an OpenCode Go key to the Vex account that owns the project. Reviewers use `hy4-flash-free`; the selected diff and trusted instructions go to that provider for review.

## Verify

- Open a small PR and check the GitHub review, the advisory Vex check, and the Actions run in Project Settings. Reviews normally start on the next minute’s scheduler tick.
- Push a different commit and confirm the new review belongs to its SHA. Redeliver a webhook and confirm it did not add a second review. Disconnect the project and confirm new deliveries no longer schedule reviews.
- If an upstream review or check write was unconfirmed, inspect GitHub for its matching run before retrying. Vex reconciles uncertain publishes by their markers and may show a failed run when GitHub cannot confirm receipt.

Reviews wait in one queue that takes turns between connected repositories, so a busy repository cannot hold up the others. A new commit on a PR cancels that PR's older reviews that have not started. A review that has started finishes or cancels its own GitHub check when it sees the PR moved on.

The review reads commit-pinned patches and runs three tool-free specialists. If exact-head CI results already exist, reviewers receive native CI pass or fail and counts of completed GitHub Actions results. Reviews start on schedule, with CI evidence omitted until it exists. Workflow names and log text stay out of the review prompt.

## Execution boundaries

- The GitHub App keeps repository credentials in the control plane. Reviewers receive bounded repository context. The CI runner receives a source archive for the exact head and a job lease.
- Use a dedicated runner for PR code. For cloud projects, keep interactive workspaces project-scoped and run untrusted jobs on a separate disposable computer.
- GitHub owns the release decision. Keep review advisory and GitHub merge checks in place while validating native CI.

For grounded reviews, keep logs private and treat repository content and command output as untrusted input.

## Protect production releases

1. As the repository owner, protect `main` with pull request reviews and the `verify` status check.
2. Create the `production` GitHub Actions environment. Set **Deployment branches and tags** to **Selected branches and tags** and add one **Branch** rule for `main`. Scope `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_DEPLOY_TOKEN` to this environment. Limit the token to the production Cloudflare resources.
3. Set the repository variable `VEX_AUTO_DEPLOY=true` after the environment is ready. The release workflow checks the protected branch and the pre-existing environment before scheduling deployment. It checks the environment identity and main commit again before using deploy credentials.

The deploy job ships the build artifact the `verify` job produced and tested; it does not build again. Before deploying, it refuses pending D1 migrations; apply them by hand first, and keep them backward compatible ([data](data.md#schema-changes-ship-before-the-code-that-needs-them)). If the API smoke test fails after the API deploy, the job runs `wrangler rollback` for the API Worker only, leaves containers as they were, skips the site deploy and fails.

## Use a dedicated Linux CI computer

Pair a dedicated Linux computer and make it the project’s computer. Give its runner account rootless Podman with cgroup v2 delegation. Install a trusted, local image for the project by digest, then run `vex ci --image <pinned-image>` on that computer. The image must supply an executable `/usr/local/bin/vex-ci` and the dependencies its recipe needs to run offline. Keep secrets and credentials out of the image.

Enable **Run pull request checks** in Project Settings. **Runner seen recently** means the paired CI process authenticated within the past minute. The result for each job is listed separately. Vex queues same-repository PR heads, stages the pinned head archive, and binds the job lease to the selected runner. If GitHub is unreachable, rate limited or answers with a server error while Vex stages the archive, the job is queued again once. A second such failure, or a permanent one such as an oversized archive, fails the job. A job token is spent by its claim, so create a new token for a requeued job. The verdict applies to that commit. GitHub Actions can verify a merge with the current base branch. The runner verifies the archive digest and executes the image without network access or host mounts. Vex keeps bounded output in the project and posts a separate terminal **Vex CI** check to GitHub.

Use `--once` to verify one job. Open a small PR, confirm the SHA and output in Project Settings, then verify the corresponding check on GitHub. GitHub Actions continues to own production releases.

For a temporary Linux host, enable native CI on the project and use **Create job token** on the queued run. Pass the token over stdin to `vex ci --once --image <pinned-image> --token-stdin`. It can claim that job's source once, within five minutes. If the token expires or you lose it, replace it on the queued run. A claim opens a bounded lease for that job's status and result. **Revoke token** cancels a queued or running job. Archiving the project revokes its job tokens. The host needs only the job token. Keep it out of shell arguments, committed workflows, and log output.

On a systemd host, put this user unit in `~/.config/systemd/user/vex-ci.service` after the first job passes. Replace the image reference with the local digest. Run it under the same unprivileged account that paired the computer.

```ini
[Unit]
Description=Vex project CI

[Service]
ExecStart=%h/.local/bin/vex ci --image sha256:<digest>
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
```

Enable the unit with `systemctl --user daemon-reload` and `systemctl --user enable --now vex-ci.service`. On a headless host, enable linger for the runner account so the user service starts at boot. Run `journalctl --user -u vex-ci.service` for runner service logs. PR job output is in Vex.

Rebuild the Vex CI image from a reviewed revision when dependency manifests, install policy, or patches change. Set the new digest in the unit and restart it between jobs.
