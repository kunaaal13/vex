import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, waitFor, within } from "@testing-library/react"
import type { BotRoutinesOverview } from "@vex/api/types"
import { type BotLook, VECTOR_ORB, lookOf } from "@vex/core/bots/avatars"
import type { Routine } from "@vex/core/routines/schema"

import { BotConnectionsContext } from "@/shared/api/bot-connection"
import { botKeys } from "@/shared/api/bot-keys"
import { createBotSocketPool } from "@/shared/api/bot-socket-pool"
import { renderPage } from "@/tests/app-harness"

import { routinesOverviewQuery } from "../api/routines-overview"
import { BotRoutineRows } from "./routines-page"

const USER = "routines-test"
const ROUTINE: Routine = {
  id: 7,
  botId: 2,
  name: "Morning check-in",
  prompt: "Check the release",
  schedule: { kind: "weekdays", time: "09:00" },
  timezone: "Asia/Kolkata",
  paused: false,
  watch: null,
  quietHours: { start: "22:00", end: "07:00" },
  checkIn: true,
  checkedAt: null,
  threadId: 42,
  nextAt: 1800000000000,
  lastRunAt: 1799900000000,
  stopWhen: null,
  pausedReason: null,
  missed: "skip",
  onLimit: "wait",
  runs: [{ at: 1799900000000, outcome: "quiet", note: "No release changes." }],
}
const BOT: BotRoutinesOverview = { botId: 2, name: "Release bot", routines: [ROUTINE], error: null }
const pools: ReturnType<typeof createBotSocketPool>[] = []

afterEach(() => {
  cleanup()

  for (const pool of pools.splice(0)) pool.close()
})

async function renderRows(
  bot = BOT,
  command: () => Promise<void> = async () => {},
  avatar?: BotLook,
) {
  const calls: { method: string; args: unknown[] | undefined }[] = []
  let refreshes = 0
  const pool = createBotSocketPool(USER, {
    connect: () => ({
      readyState: 1,
      call: async <T,>(method: string, args?: unknown[]): Promise<T> => {
        calls.push({ method, args })
        await command()

        return undefined as T
      },
      addEventListener: () => {},
      close: () => {},
    }),
  })

  pools.push(pool)
  const view = await renderPage(() => (
    <BotConnectionsContext value={{ userId: USER, pool }}>
      <section aria-label="Scheduled routines" className="grid gap-3">
        <BotRoutineRows
          userId={USER}
          bot={bot}
          avatar={avatar}
          reload={() => {
            refreshes += 1
          }}
        />
      </section>
    </BotConnectionsContext>
  ))

  return { ...view, calls, refreshes: () => refreshes }
}

test("routine identity, schedule timezone, next run and result remain separate", async () => {
  const view = await renderRows()

  expect(view.getByRole("heading", { name: ROUTINE.name })).toBeTruthy()
  expect(view.getByText("Asia/Kolkata")).toBeTruthy()
  expect(view.getByText("Next run")).toBeTruthy()
  expect(view.getByText("Last result")).toBeTruthy()
  expect(view.getByText("No release changes.")).toBeTruthy()
  expect(view.getByRole("link", { name: "Release bot" }).getAttribute("href")).toBe(
    "/bots/2/settings/routines",
  )
  expect(view.getByRole("link", { name: "Open output" }).getAttribute("href")).toBe(
    "/bots/2?thread=42",
  )
  expect(
    view.container.querySelector(`time[datetime="${new Date(ROUTINE.nextAt!).toISOString()}"]`),
  ).not.toBeNull()
})

test("Run now dispatches the real command and invalidates both routine queries", async () => {
  const view = await renderRows()
  const overviewKey = routinesOverviewQuery(USER).queryKey
  const botKey = botKeys.resource(USER, BOT.botId, "routines")

  view.client.setQueryData(overviewKey, [BOT])
  view.client.setQueryData(botKey, [ROUTINE])
  fireEvent.click(view.getByRole("button", { name: "Run now" }))
  await waitFor(() => expect(view.calls).toEqual([{ method: "runRoutineNow", args: [{ id: 7 }] }]))
  await waitFor(() => expect(view.client.getQueryState(overviewKey)?.isInvalidated).toBe(true))
  expect(view.client.getQueryState(botKey)?.isInvalidated).toBe(true)
})

test("Pause uses the existing command without enabling or running", async () => {
  const view = await renderRows()

  fireEvent.click(view.getByRole("button", { name: `Actions for ${ROUTINE.name}` }))
  fireEvent.click(await view.findByRole("menuitem", { name: "Pause" }))
  await waitFor(() =>
    expect(view.calls).toEqual([{ method: "setRoutinePaused", args: [{ id: 7, paused: true }] }]),
  )
})

test("Enable requires schedule preview and explicit confirmation", async () => {
  const view = await renderRows({ ...BOT, routines: [{ ...ROUTINE, paused: true, nextAt: null }] })

  expect(view.getByText("Paused")).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: `Actions for ${ROUTINE.name}` }))
  fireEvent.click(await view.findByRole("menuitem", { name: "Enable…" }))
  const dialog = await view.findByRole("dialog")

  expect(within(dialog).getByText("Next scheduled runs · your local time")).toBeTruthy()
  expect(
    within(dialog).getByText(
      "Quiet hours included. Busy chats and unchanged watches may skip a run.",
    ),
  ).toBeTruthy()
  expect(view.calls).toEqual([])
  fireEvent.click(within(dialog).getByRole("button", { name: "Enable routine" }))
  await waitFor(() =>
    expect(view.calls).toEqual([{ method: "setRoutinePaused", args: [{ id: 7, paused: false }] }]),
  )
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull())
})

test("pending command disables every Run now for that bot and failure re-enables them", async () => {
  const deferred = Promise.withResolvers<void>()
  const view = await renderRows(
    { ...BOT, routines: [ROUTINE, { ...ROUTINE, id: 8, name: "Evening check" }] },
    () => deferred.promise,
  )

  fireEvent.click(view.getAllByRole("button", { name: "Run now" })[0]!)
  await waitFor(() => {
    for (const button of view.getAllByRole("button", { name: "Run now" }))
      expect(button.hasAttribute("disabled")).toBe(true)
  })
  deferred.reject(new Error("Computer offline"))
  await waitFor(() => {
    for (const button of view.getAllByRole("button", { name: "Run now" }))
      expect(button.hasAttribute("disabled")).toBe(false)
  })
  expect(view.calls).toHaveLength(1)
  expect(view.getByRole("heading", { name: "Evening check" })).toBeTruthy()
})

test("bot failures preserve stale rows, identify the bot and offer refresh", async () => {
  const view = await renderRows({ ...BOT, error: "Could not load routines" })

  expect(view.getByRole("alert").textContent).toContain("Release bot: Could not load routines")
  expect(view.getByRole("heading", { name: ROUTINE.name })).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: "Refresh" }))
  expect(view.refreshes()).toBe(1)
})

test("paused reason and blocked recovery remain visible alongside no scheduled run", async () => {
  const view = await renderRows({
    ...BOT,
    routines: [
      {
        ...ROUTINE,
        paused: true,
        nextAt: null,
        pausedReason: "Repeated failures",
        runs: [{ at: 1799900000000, outcome: "blocked", note: "Tool permission required." }],
      },
    ],
  })

  expect(view.getByText("No scheduled run")).toBeTruthy()
  expect(view.getByText("Repeated failures")).toBeTruthy()
  expect(view.getByText("Tool permission required.")).toBeTruthy()
  expect(
    view.getByText("Review this bot’s tool rules before enabling unattended actions."),
  ).toBeTruthy()
})

for (const [name, avatar] of [
  ["saved bot", lookOf("blue-rectangle")],
  ["Vector", VECTOR_ORB],
] as const) {
  test(`routine bot identity uses the standard avatar (${name})`, async () => {
    const view = await renderRows(BOT, async () => {}, avatar)
    const link = view.getByRole("link", { name: "Release bot" })

    expect(link.querySelector("canvas")).not.toBeNull()
    expect(link.querySelector('[aria-hidden="true"]')).not.toBeNull()
    expect(link.textContent).toBe("Release bot")
  })
}

test("missing roster identity keeps the name and destination without inventing an avatar", async () => {
  const view = await renderRows()
  const link = view.getByRole("link", { name: "Release bot" })

  expect(link.querySelector("canvas")).toBeNull()
  expect(link.getAttribute("href")).toBe("/bots/2/settings/routines")
})

test("each routine has its own opaque bordered card, including routines owned by the same bot", async () => {
  const view = await renderRows({
    ...BOT,
    routines: [ROUTINE, { ...ROUTINE, id: 8, name: "Evening check" }],
  })
  const first = view.getByRole("heading", { name: ROUTINE.name }).closest(".rounded-xl")
  const second = view.getByRole("heading", { name: "Evening check" }).closest(".rounded-xl")

  expect(first).not.toBeNull()
  expect(second).not.toBeNull()
  expect(first === second).toBe(false)

  for (const card of [first, second]) {
    expect(card?.classList.contains("bg-card")).toBe(true)
    expect(card?.classList.contains("border")).toBe(true)
    expect(card?.parentElement?.getAttribute("aria-label")).toBe("Scheduled routines")
  }
})

test("bot identity stays unadorned while routine actions keep their underlines", async () => {
  const view = await renderRows()
  const identity = view.getByRole("link", { name: "Release bot" })

  expect(identity.classList.contains("underline")).toBe(false)
  expect(identity.classList.contains("no-underline")).toBe(true)
  expect(identity.classList.contains("items-center")).toBe(true)
  expect(identity.parentElement?.classList.contains("items-center")).toBe(true)
  expect(identity.parentElement?.classList.contains("flex-wrap")).toBe(true)
  expect(identity.classList.contains("focus-visible:focus-ring")).toBe(true)
  expect(view.getByRole("button", { name: "Run now" }).classList.contains("underline")).toBe(true)
  expect(view.getByRole("link", { name: "Open output" }).classList.contains("underline")).toBe(true)
})
