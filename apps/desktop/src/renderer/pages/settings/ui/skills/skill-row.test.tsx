import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import type { Skill } from "@vex/core/skills/schema"

import { renderPage } from "@/tests/app-harness"

import { SkillRow } from "./skill-row"

afterEach(cleanup)

const skill: Skill = {
  id: 1,
  name: "research",
  description: "Read primary sources before writing a report.",
  body: "Read sources.",
  source: null,
  global: false,
  updatedAt: 0,
  version: null,
  digest: null,
  files: [],
}

test("a skill explains its reach and lets the owner grant it to every bot", async () => {
  const global = mock((_value: boolean) => undefined)
  const view = await renderPage(() => (
    <SkillRow
      skill={skill}
      usedBy={2}
      pending={false}
      onGlobal={global}
      onEdit={() => undefined}
      onDelete={() => undefined}
    />
  ))

  expect(view.getByText(/Used by 2 bots/)).toBeTruthy()
  fireEvent.click(view.getByRole("switch", { name: "Give research to every bot" }))
  expect(global.mock.calls.length).toBe(1)
  expect(global.mock.calls[0]?.[0]).toBe(true)
})

test("pending writes keep the global grant control disabled", async () => {
  const global = mock((_value: boolean) => undefined)
  const view = await renderPage(() => (
    <SkillRow
      skill={{ ...skill, global: true }}
      usedBy={0}
      pending
      onGlobal={global}
      onEdit={() => undefined}
      onDelete={() => undefined}
    />
  ))

  expect(view.getByText(/In every chat/)).toBeTruthy()
  expect(
    view.getByRole("switch", { name: "Give research to every bot" }).getAttribute("aria-disabled"),
  ).toBe("true")
  expect(global).not.toHaveBeenCalled()
})
