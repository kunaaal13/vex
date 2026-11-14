import { expect, test } from "bun:test"

import { summarizeActivity, type ToolCallView } from "./tool-calls"

test("a run of calls reads as what was done, in order", () => {
  const call = (
    name: string,
    kind: ToolCallView["kind"],
    status: ToolCallView["status"] = "ok",
  ) => ({
    name,
    kind,
    status,
    diffs: [],
  })

  expect(
    summarizeActivity(
      [
        call("Read a.ts", "read"),
        call("Read b.ts", "read"),
        call("`bun test`", "execute", "failed"),
        call("web_fetch", null),
        call("linear__create_issue", null),
      ],
      (name) => name.replace("__", " · "),
    ),
  ).toBe("Read 2 files, ran 1 command, fetched 1 page, used linear · create_issue · 1 failed")
})
