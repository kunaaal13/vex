import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import type { StandingPermission } from "@vex/core/protocol/permissions"

import { renderPage } from "@/tests/app-harness"

import { BoundTargets } from "./bound-targets"

afterEach(cleanup)

function ruleOver(targetGlobs: string[]): StandingPermission {
  return {
    id: "sr-targets",
    scope: "team",
    botId: null,
    effect: "allow",
    policy: "Always allow emailing my team",
    category: "external_communication",
    toolPattern: null,
    targetGlobs,
    source: "settings",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
  }
}

test("a home target reads as the person wrote it, not as a folder at the root", async () => {
  const view = await renderPage(() => <BoundTargets rule={ruleOver(["~/skills"])} />)

  expect(view.getByText("~/skills")).toBeDefined()
})

test("every target a rule names is reachable, including the ones past the third", async () => {
  const view = await renderPage(() => (
    <BoundTargets
      rule={ruleOver(["alice@a.com", "bob@b.com", "carol@c.com", "dave@d.com", "eve@e.com"])}
    />
  ))

  expect(view.queryByText("dave@d.com")).toBeNull()

  fireEvent.click(view.getByRole("button", { name: /show the 2 more targets/i }))

  expect(view.getByText("dave@d.com")).toBeDefined()
  expect(view.getByText("eve@e.com")).toBeDefined()
  expect(view.queryByRole("button", { name: /more targets/i })).toBeNull()
})
