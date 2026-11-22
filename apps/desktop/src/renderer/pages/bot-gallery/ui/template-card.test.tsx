import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render } from "@testing-library/react"
import { lookOf } from "@vex/core/bots/avatars"
import type { TemplateListing } from "@vex/core/templates/template-schema"

import { TemplateCard } from "./template-card"

afterEach(cleanup)

const template: TemplateListing = {
  id: "researcher",
  name: "Research assistant",
  category: "Personal",
  tagline:
    "Finds sources and turns long research into a useful summary without losing the details.",
  description: "Research with sources.",
  creator: "Vex",
  avatar: lookOf("blue-rectangle"),
  role: "Research with sources.",
  skills: [],
  mcpServers: [],
  routines: [],
  starterPrompts: [],
  source: "builtin",
  mine: false,
  sourceBotId: null,
  updatedAt: null,
  hasAvatarPreview: false,
  skillSummaries: [],
  servers: [],
}

test("the entire opaque gallery card opens the existing template details", () => {
  let opened: TemplateListing | undefined
  const view = render(
    <ul>
      <TemplateCard
        template={template}
        onOpen={(value) => {
          opened = value
        }}
      />
    </ul>,
  )
  const button = view.getByRole("button", { name: /Research assistant/ })

  expect(button.getAttribute("type")).toBe("button")
  expect(button.className).toContain("bg-card")
  expect(button.className).toContain("rounded-xl")
  expect(button.className).toContain("focus-visible:focus-ring")
  expect(view.getByText(template.name).className).not.toContain("underline")
  expect(view.getByText(template.tagline).className).not.toContain("truncate")
  fireEvent.click(button)
  expect(opened).toBe(template)
})

test("published cards retain their creator and do not clamp their identity", () => {
  const published = {
    ...template,
    source: "published",
    creator: "A very long creator name",
  } as const
  const view = render(
    <ul>
      <TemplateCard template={published} onOpen={() => undefined} />
    </ul>,
  )

  expect(view.getByText(`by ${published.creator}`).className).not.toContain("truncate")
  expect(view.getByText(published.name).className).toContain("break-words")
})
