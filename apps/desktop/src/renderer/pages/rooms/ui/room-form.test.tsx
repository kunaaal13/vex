import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, waitFor } from "@testing-library/react"
import { VECTOR_ORB } from "@vex/core/bots/avatars"
import { Bot } from "@vex/core/bots/schema"

import { renderPage } from "@/tests/app-harness"

import { RoomForm } from "./room-form"

const BOT = Bot.parse({
  id: 2,
  name: "Release assistant",
  role: "Checks releases",
  avatar: VECTOR_ORB,
  engineId: "codex",
  model: "default",
  createdAt: 1,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  starterPrompts: [],
  kind: "bot",
})

afterEach(cleanup)

test("room member cards retain names, engine and editable membership", async () => {
  const submitted: { name: string; botIds: number[] }[] = []
  const view = await renderPage(() => (
    <RoomForm
      placement="page"
      bots={[BOT]}
      initial={{ name: "Release planning", botIds: [] }}
      submitLabel="Create room"
      onSubmit={async (input) => {
        submitted.push(input)
      }}
    />
  ))

  expect(view.getByText(BOT.name)).toBeTruthy()
  expect(view.getByText("Codex")).toBeTruthy()

  const member = view.getByRole("switch", { name: `${BOT.name} is in this room` })

  expect(member.getAttribute("aria-checked")).toBe("false")
  fireEvent.click(member)
  await waitFor(() => expect(member.getAttribute("aria-checked")).toBe("true"))
  fireEvent.click(view.getByRole("button", { name: "Create room" }))
  await waitFor(() => expect(submitted).toEqual([{ name: "Release planning", botIds: [BOT.id] }]))
})

test("edit room keeps cancel separate from saving", async () => {
  let cancelled = false
  const view = await renderPage(() => (
    <RoomForm
      bots={[BOT]}
      initial={{ name: "Release planning", botIds: [BOT.id] }}
      submitLabel="Save room"
      onSubmit={async () => {}}
      onCancel={() => {
        cancelled = true
      }}
    />
  ))

  expect(view.getByRole("switch").getAttribute("aria-checked")).toBe("true")

  const cancel = view.getByRole("button", { name: "Cancel" })

  expect(cancel.getAttribute("type")).toBe("button")
  fireEvent.click(cancel)
  expect(cancelled).toBe(true)
})
