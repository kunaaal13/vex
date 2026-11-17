import { describe, expect, test } from "bun:test"

import { effectOf, guessesReadOnly, mcpToolDefs, toolNameWords } from "./mcp-catalog"

describe("tool name words", () => {
  test("split on underscores, dashes, dots and camelCase", () => {
    expect(toolNameWords("get_issue-comments.v2")).toEqual(["get", "issue", "comments", "v2"])
    expect(toolNameWords("listFiles")).toEqual(["list", "files"])
    expect(toolNameWords("searchHTMLPages")).toEqual(["search", "html", "pages"])
  })
})

describe("guessing a read-only tool from its name", () => {
  test("a leading read verb with no change word reads", () => {
    for (const name of [
      "get_issue",
      "listFiles",
      "search-docs",
      "read_file",
      "fetch_page",
      "find_user",
      "query_database",
      "describe_table",
      "show_status",
      "view_event",
      "lookup_contact",
      "look_up_contact",
      "count_messages",
    ]) {
      expect(guessesReadOnly(name)).toBe(true)
    }
  })

  test("a change word anywhere makes it a change", () => {
    for (const name of [
      "get_or_create_user",
      "list_and_delete_old",
      "searchAndReplace",
      "fetch_then_send",
      "read_and_set_flag",
      "query_execute",
      "find_post",
    ]) {
      expect(guessesReadOnly(name)).toBe(false)
    }
  })

  test("a name that does not start with a read verb is a change", () => {
    for (const name of ["create_issue", "issues", "send_email", "notion_page", "", "browse"]) {
      expect(guessesReadOnly(name)).toBe(name === "browse")
    }
  })

  test("the server's own name in front of the verb is skipped", () => {
    expect(guessesReadOnly("linear_list_issues", "Linear")).toBe(true)
    expect(guessesReadOnly("linear_list_issues")).toBe(false)
    expect(guessesReadOnly("linear_create_issue", "Linear")).toBe(false)
  })
})

describe("effectOf", () => {
  test("explicit hints always win over the name", () => {
    expect(effectOf({ readOnlyHint: true }, "delete_everything")).toBe("read")
    expect(effectOf({ readOnlyHint: false }, "get_issue")).toBe("write")
    expect(effectOf({ destructiveHint: true }, "get_issue")).toBe("destructive")
    expect(effectOf({ destructiveHint: false }, "get_issue")).toBe("write")
  })

  test("without hints, the name decides, and unsure is a change", () => {
    expect(effectOf(undefined, "get_issue")).toBe("read")
    expect(effectOf({}, "list_files")).toBe("read")
    expect(effectOf(undefined, "create_issue")).toBe("write")
    expect(effectOf(undefined)).toBe("write")
  })
})

test("mcpToolDefs guesses unannotated tools by name, after the server's name", () => {
  const defs = mcpToolDefs(
    [
      { serverId: "s1", name: "github_get_issue", inputSchema: {} },
      { serverId: "s1", name: "create_issue", inputSchema: {} },
      { serverId: "s1", name: "list_repos", inputSchema: {}, annotations: { readOnlyHint: false } },
    ],
    new Map([["s1", "GitHub"]]),
    new Set(["s1"]),
  )

  expect(defs.map((def) => [def.name, def.effect])).toEqual([
    ["GitHub__github_get_issue", "read"],
    ["GitHub__create_issue", "write"],
    ["GitHub__list_repos", "write"],
  ])
})
