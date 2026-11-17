import { describe, expect, test } from "bun:test"

import { BROWSER_TOOLS } from "@vex/core/browser/browser-catalog"
import { COMMITMENT_TOOLS } from "@vex/core/commitments/tools"
import { ROUTINE_PROPOSE } from "@vex/core/routines/routine-tools"
import {
  BUILTIN_TOOLS,
  FILE_CREATE,
  messageBotTool,
  RENDER_HTML,
  SKILL_READ,
  SKILL_SAVE,
  USER_MEMORY_WRITE,
} from "@vex/core/tools/builtin-catalog"
import { PIN_MESSAGE } from "@vex/core/tools/pin-message"
import { REACT, SHOW, SKILL_SUGGEST, SUGGEST_REPLIES } from "@vex/core/tools/reply-tools"

import { BUILTIN_GROUPS } from "./builtin-groups"

// Vector's tools are left out: Vector is a built-in bot whose tools page is not this one.
const catalogs = [
  ...BUILTIN_TOOLS,
  SKILL_READ,
  SKILL_SAVE,
  USER_MEMORY_WRITE,
  FILE_CREATE,
  RENDER_HTML,
  SHOW,
  SUGGEST_REPLIES,
  SKILL_SUGGEST,
  REACT,
  PIN_MESSAGE,
  messageBotTool([]),
  ...BROWSER_TOOLS,
  ...COMMITMENT_TOOLS,
  ROUTINE_PROPOSE,
]

describe("built-in tool groups", () => {
  test("every built-in action class has exactly one row the user can change", () => {
    const fromCatalogs = new Set(catalogs.map((tool) => tool.actionClass))
    const listed = BUILTIN_GROUPS.map((group) => group.actionClass)

    expect(new Set(listed).size).toBe(listed.length)
    expect(new Set(listed)).toEqual(fromCatalogs)
  })
})
