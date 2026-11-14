import { expect, test } from "bun:test"

import { editLabel, summarizeActivity, type ToolCallView } from "./tool-calls"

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

test("edits count distinct files and name the file", () => {
  const created = { path: "demo/notes.md", oldText: null, newText: "a" }
  const edited = { path: "demo/notes.md", oldText: "a", newText: "b" }
  const call = (diffs: (typeof created | typeof edited)[]) => ({
    name: "Editing files",
    kind: "edit" as const,
    status: "ok" as const,
    diffs,
  })

  expect(summarizeActivity([call([created]), call([edited])], (name) => name)).toBe("Edited 1 file")
  expect(editLabel([created])).toBe("Created notes.md")
  expect(editLabel([edited])).toBe("Edited notes.md")
})
