import { expect, test } from "bun:test"

import { GitHubRequestError, GitHubUnreachable, isTransientGitHubFailure } from "./github"

test("an outage, a timeout or a rate limit may pass; a refusal or bad archive is final", () => {
  for (const cause of [
    new GitHubUnreachable(),
    new GitHubRequestError(502),
    new GitHubRequestError(429),
    new GitHubRequestError(408),
  ]) {
    expect(isTransientGitHubFailure(cause)).toBe(true)
  }

  for (const cause of [
    new GitHubRequestError(404),
    new GitHubRequestError(403),
    new Error("The GitHub source archive is invalid or exceeds the size limit."),
  ]) {
    expect(isTransientGitHubFailure(cause)).toBe(false)
  }
})
