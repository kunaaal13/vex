import { expect, test } from "bun:test"

import { readSkill } from "./read"

test("skill reading returns instructions, lists files, and reads exact paths", () => {
  const skill = { name: "guide", description: "A guide", body: "Do this" }
  const bundled = { ...skill, files: [{ path: "ref.md", content: "Reference" }] }

  expect(readSkill(skill, "")).toEqual({ ok: true, output: "Do this" })
  expect(readSkill(bundled, "")).toEqual({
    ok: true,
    output: "Do this\n\n[Files of this skill; read one with skill_read and file]\n- ref.md",
  })
  expect(readSkill(bundled, "ref.md")).toEqual({ ok: true, output: "Reference" })
  expect(readSkill(bundled, "missing")).toEqual({
    ok: false,
    output: "guide has no file missing. Its files: ref.md",
  })
  expect(readSkill(skill, "missing")).toEqual({
    ok: false,
    output: "guide has no file missing. Its files: none",
  })
})
