import { describe, expect, test } from "bun:test"

import { type ItemEvent, itemEvent, LEGACY_MARKER, VEX_MARKER } from "./item-events"

const repository = { full_name: "Acme/Widgets" }
const pr = {
  number: 12,
  html_url: "https://github.com/Acme/Widgets/pull/12",
  title: "Faster widgets",
  state: "open",
  draft: false,
  merged: false,
  head: { ref: "ada/fast", sha: "abcdef1234567890" },
}

const github = (type: string, payload: object): ItemEvent | null =>
  itemEvent("github", { type, action: null }, JSON.parse(JSON.stringify(payload)))

describe("GitHub CI", () => {
  test("a failed workflow run wakes, keyed by pull request and branch", () => {
    const event = github("workflow_run", {
      action: "completed",
      repository,
      workflow_run: {
        name: "build",
        head_branch: "ada/fast",
        head_sha: "abcdef1234567890",
        conclusion: "failure",
        html_url: "https://github.com/Acme/Widgets/actions/runs/1",
        pull_requests: [{ number: 12 }],
      },
    })

    expect(event?.keys).toEqual(["github:acme/widgets#12", "github:acme/widgets@ada/fast"])
    expect(event?.update.ci).toEqual({ state: "failing", sha: "abcdef1234567890" })
    expect(event?.wake?.kind).toBe("ci_failed")
    expect(event?.wake?.headline).toBe("CI failed: build on abcdef1")
  })

  test("a fork's check suite with no pull request still matches by branch", () => {
    const event = github("check_suite", {
      action: "completed",
      repository,
      check_suite: {
        head_branch: "ada/fast",
        head_sha: "abc",
        conclusion: "success",
        pull_requests: [],
      },
    })

    expect(event?.keys).toEqual(["github:acme/widgets@ada/fast"])
    expect(event?.update.ci?.state).toBe("passing")
    expect(event?.wake).toBeNull()
  })

  test("a running check only marks CI pending", () => {
    const event = github("check_run", {
      action: "created",
      repository,
      check_run: {
        name: "lint",
        head_sha: "abc",
        conclusion: null,
        pull_requests: [{ number: 12 }],
      },
    })

    expect(event?.update.ci?.state).toBe("pending")
    expect(event?.wake).toBeNull()
  })
})

const comment = (author_association: string, body: string, type = "User") => ({
  body,
  html_url: "https://github.com/Acme/Widgets/pull/12#c1",
  author_association,
  user: { login: "grace", type },
})

const issueComment = (association: string, body: string, type?: string) =>
  github("issue_comment", {
    action: "created",
    repository,
    issue: { number: 12, title: "Faster widgets", state: "open", html_url: pr.html_url },
    comment: comment(association, body, type),
  })

const linearComment = (body: string) =>
  itemEvent("linear", null, {
    action: "create",
    type: "Comment",
    data: { body, issue: { identifier: "ENG-7" }, user: { name: "Ada" } },
  })

describe("GitHub comments and reviews", () => {
  test("a maintainer's comment wakes; others and our own do not", () => {
    const run = issueComment

    expect(run("MEMBER", "Please rename this")?.wake?.detail).toBe("Please rename this")
    expect(run("CONTRIBUTOR", "drive-by")?.wake).toBeNull()
    expect(run("OWNER", `Done ${VEX_MARKER}`)?.quiet).toBe("Written from a Vex chat")
    expect(run("OWNER", `Done ${LEGACY_MARKER}`)?.quiet).toBe("Written from a Vex chat")
    expect(run("MEMBER", "beep", "Bot")?.wake).toBeNull()
  })

  test("a review sets the review state and wakes", () => {
    const event = github("pull_request_review", {
      action: "submitted",
      repository,
      pull_request: pr,
      review: { ...comment("COLLABORATOR", "Needs tests"), state: "changes_requested" },
    })

    expect(event?.update.review).toBe("changes_requested")
    expect(event?.wake?.headline).toBe("grace requested changes")
  })
})

describe("GitHub pull request state", () => {
  test("merged wakes; synchronize resets CI to pending for the new head", () => {
    const merged = github("pull_request", {
      action: "closed",
      repository,
      sender: { login: "grace" },
      pull_request: { ...pr, state: "closed", merged: true },
    })
    const pushed = github("pull_request", { action: "synchronize", repository, pull_request: pr })

    expect(merged?.update.state).toBe("merged")
    expect(merged?.wake?.headline).toBe("Pull request merged by grace")
    expect(pushed?.update.ci).toEqual({ state: "pending", sha: "abcdef1234567890" })
    expect(pushed?.wake).toBeNull()
  })

  test("events Kriyabot does not read, and bad payloads, are not item events", () => {
    expect(github("push", { ref: "refs/heads/main" })).toBeNull()
    expect(github("pull_request", { action: "closed" })).toBeNull()
    expect(itemEvent("stripe", { type: "invoice.paid", action: null }, {})).toBeNull()
  })
})

describe("Linear", () => {
  test("a state change wakes; a comment wakes unless it is our own", () => {
    const moved = itemEvent("linear", null, {
      action: "update",
      type: "Issue",
      data: {
        identifier: "eng-7",
        title: "Fix login",
        url: "https://linear.app/acme/issue/ENG-7/fix-login",
        state: { type: "completed", name: "Done" },
      },
      updatedFrom: { stateId: "s1" },
    })

    expect(moved?.keys).toEqual(["linear:ENG-7"])
    expect(moved?.update.state).toBe("done")
    expect(moved?.wake?.headline).toBe("Moved to Done")
    expect(linearComment("Can you look?")?.wake?.headline).toBe("Ada commented")
    expect(linearComment(`ok ${VEX_MARKER}`)?.wake).toBeNull()
    expect(linearComment(`ok ${LEGACY_MARKER}`)?.wake).toBeNull()
  })
})
