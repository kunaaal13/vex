import { afterEach, expect, mock, test } from "bun:test"

import { act, cleanup, fireEvent, within } from "@testing-library/react"
import { DeskCard } from "@vex/core/desk/schema"
import type { ComponentProps } from "react"

import { renderPage } from "@/tests/app-harness"

import { DeskNote, DeskTask } from "./desk-cards"

afterEach(cleanup)

const card = DeskCard.parse({
  id: "release",
  botId: 1,
  threadId: 1,
  turnId: 1,
  title: "0.4 is ready to notarise",
  why: "The build passed and the only thing left is the certificate.",
  found: "The notarisation certificate expires in nine days. The build is signed.",
  sources: [{ label: "Build log", url: "https://example.com/build" }],
  actions: [{ id: "notarise", label: "Notarise", prompt: "Notarise the signed build." }],
  status: "open",
  snoozeUntil: null,
  createdAt: 0,
  actedActionId: null,
  actedTurnId: null,
})

function actions(pending = false): ComponentProps<typeof DeskTask>["desk"] {
  return {
    act: { isPending: pending, mutate: mock() },
    update: { isPending: false, mutate: mock() },
  }
}

async function task(item = card, pending = false) {
  const desk = actions(pending)
  const view = await renderPage(() => (
    <DeskTask card={item} bot={undefined} now={4 * 86_400_000} desk={desk} onOpenChat={mock()} />
  ))

  return { ...view, desk }
}

test("task groups metadata separately and aligns sources with the semantic primary action", async () => {
  const view = await task()
  const title = view.getByRole("heading", { name: card.title })
  const footer = view.getByRole("contentinfo")
  const source = within(footer).getByRole("link", { name: "Build log" })
  const primary = within(footer).getByRole("button", { name: /Notarise/ })

  expect(title.parentElement?.className).toContain("grid")
  expect(title.parentElement?.textContent).toContain("A bot")
  expect(footer.className).toContain("flex-wrap")
  expect(footer.className).not.toContain("border-t")
  expect(source.getAttribute("href")).toBe("https://example.com/build")
  expect(source.className).toContain("focus-visible:focus-ring")
  expect(primary.className).toContain("bg-primary")
  expect(primary.parentElement?.className).toContain("ms-auto")
  expect(primary.hasAttribute("data-roving-item")).toBe(true)

  fireEvent.click(primary)
  expect(view.desk.act.mutate).toHaveBeenCalledWith({ card, action: card.actions[0] })
})

test("the focused legacy primary keeps A while pending work disables click and shortcut", async () => {
  const view = await task()
  const button = view.getByRole("button", { name: /Notarise/ })

  act(() => button.focus())
  fireEvent.keyDown(button, { key: "a" })
  expect(view.desk.act.mutate).toHaveBeenCalledTimes(1)
  cleanup()

  const pending = await task(card, true)
  const disabled = pending.getByRole("button", { name: /Notarise/ })
  const source = pending.getByRole("link", { name: "Build log" })

  expect(disabled).toHaveProperty("disabled", true)
  expect(pending.getByRole("article").getAttribute("aria-busy")).toBe("true")
  act(() => source.focus())
  fireEvent.click(disabled)
  fireEvent.keyDown(source, { key: "a" })
  expect(pending.desk.act.mutate).not.toHaveBeenCalled()
})

test("structured choices retain impact and recommendation without an implicit A action", async () => {
  const decision = DeskCard.parse({
    ...card,
    actions: [
      {
        id: "renew",
        label: "Renew first",
        prompt: "Renew the certificate.",
        decision: { recommendation: "Avoid expiry." },
      },
      { id: "wait", label: "Wait", prompt: "Leave the release paused.", decision: {} },
    ],
  })
  const view = await task(decision)
  const choice = view.getByRole("button", { name: "Renew first" })

  expect(view.getByRole("list", { name: "Choices" })).toBeTruthy()
  expect(view.getByText("Renew the certificate.")).toBeTruthy()
  expect(view.getByText(/Avoid expiry/)).toBeTruthy()
  expect(view.getByRole("link", { name: "Build log" })).toBeTruthy()
  act(() => choice.focus())
  fireEvent.keyDown(choice, { key: "a" })
  expect(view.desk.act.mutate).not.toHaveBeenCalled()
  fireEvent.click(choice)
  expect(view.desk.act.mutate).toHaveBeenCalledWith({ card: decision, action: decision.actions[0] })
})

test("expanded notes retain their supporting source links", async () => {
  const desk = actions()
  const note = { ...card, actions: [] }
  const view = await renderPage(() => (
    <DeskNote card={note} bot={undefined} now={4 * 86_400_000} desk={desk} onOpenChat={mock()} />
  ))

  fireEvent.click(view.getByRole("button", { name: `Show ${card.title}` }))
  expect(view.getByRole("link", { name: "Build log" }).getAttribute("href")).toBe(
    "https://example.com/build",
  )
})
