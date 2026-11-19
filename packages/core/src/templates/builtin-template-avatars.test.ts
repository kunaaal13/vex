import { expect, test } from "bun:test"

import { orbIsTaken, pickOrb, pickTemplateOrb } from "@vex/core/bots/avatars"

import { BUILTIN_TEMPLATES } from "./builtin-templates"

const namedTemplates = [
  { id: "content-assistant", variant: "bloom" },
  { id: "data-assistant", variant: "signal" },
] as const

for (const { id, variant } of namedTemplates) {
  test(`${id} offers the approved ${variant} identity and reallocates when occupied`, () => {
    const template = BUILTIN_TEMPLATES.find((item) => item.id === id)

    if (!template) throw new Error(`Missing built-in template: ${id}`)

    const expected = pickOrb(template.name, template.role, [], undefined, undefined, variant)

    expect(template.avatar).toEqual(expected)
    expect(pickTemplateOrb(template.name, template.role, [], template.avatar)).toEqual(expected)

    const occupied = pickTemplateOrb(template.name, template.role, [expected], template.avatar)

    expect(orbIsTaken(occupied, [expected])).toBe(false)
    expect("sculpture" in occupied).toBe(false)
  })
}

test("all other built-in templates keep classic avatars", () => {
  const classic = BUILTIN_TEMPLATES.flatMap((template) => {
    if (template.id === "content-assistant" || template.id === "data-assistant") return []

    return [template.avatar]
  })

  expect(classic).toHaveLength(BUILTIN_TEMPLATES.length - namedTemplates.length)

  for (const avatar of classic) expect("sculpture" in avatar).toBe(false)
})
