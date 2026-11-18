import { expect, test } from "bun:test"

import type { EngineEvent } from "@vex/core/engines/events"

import { apiAttempt, cliAttempt, runAttempts, checkCliDispatch } from "./attempt"

async function* stream(...events: EngineEvent[]) {
  yield* events
}

const api = { label: "API", subscription: false }

function journal() {
  const events: EngineEvent[] = []

  return {
    events,
    append: (event: EngineEvent) => events.push(event),
    unfinished: (message: string) => events.push({ type: "error", message }),
    speak: () => undefined,
  }
}

test("a successful primary streams its reply followed by one terminal event", async () => {
  const log = journal()
  const reply = stream({ type: "text", delta: "hello" }, { type: "done" }, { type: "done" })

  expect(await apiAttempt(reply, api, log)).toEqual({ kind: "ended", outcome: "done" })
  expect(log.events).toEqual([{ type: "text", delta: "hello" }, { type: "done" }])
})

test("a tool call a provider streams as text never reaches the chat", async () => {
  const log = journal()
  const reply = stream(
    { type: "text", delta: '{ "question": "When?", "options": [ {"label": "6 P' },
    { type: "text", delta: 'M"}] }' },
    { type: "text", delta: " Saved it." },
    { type: "done" },
  )

  expect(await apiAttempt(reply, api, log)).toEqual({ kind: "ended", outcome: "done" })
  expect(log.events).toEqual([{ type: "text", delta: "Saved it." }, { type: "done" }])
})

test("a stream that ends without a terminal event still says what the gate did", async () => {
  const spoken: string[] = []
  const log = { ...journal(), speak: () => spoken.push("gate") }

  await apiAttempt(
    stream({ type: "text", delta: "Done." }, { type: "text", delta: " And" }),
    api,
    log,
  )

  expect(spoken).toEqual(["gate"])
  expect(log.events.at(-1)).toEqual({
    type: "error",
    message: "The engine stopped without finishing",
  })
})

test("what the gate did is said before the final failure", async () => {
  const spoken: string[] = []
  const log = {
    ...journal(),
    append: (event: EngineEvent) => spoken.push(event.type),
    speak: () => spoken.push("gate"),
  }

  const failed = await apiAttempt(stream({ type: "error", message: "503 overloaded" }), api, log)

  expect(spoken).toEqual([])

  if (failed.kind !== "failed") throw new Error("Expected a fallback candidate")

  await failed.settle()

  expect(spoken).toEqual(["gate", "error"])
})

const primary = { engineId: "primary", model: "first" }
const backup = { engineId: "backup", model: "second" }

test.each([true, false])(
  "a switch preserves partial text and settles only the last engine (backup succeeds: %s)",
  async (success) => {
    const events: (EngineEvent | "engine_switch" | "limit")[] = []
    const outcome = await runAttempts(
      primary,
      async (choice) => {
        if (choice === primary) {
          return apiAttempt(
            stream(
              { type: "text", delta: "partial" },
              { type: "error", message: "503 overloaded" },
            ),
            api,
            {
              append: (event) => events.push(event),
              unfinished: () => {
                throw new Error("unexpected stream end")
              },
              speak: () => undefined,
            },
          )
        }

        const reply = success ? "answer" : "usage limit reached"

        events.push({ type: "text", delta: reply })

        return cliAttempt(reply, "CLI", {
          done: () => events.push({ type: "done" }),
          limit: async () => {
            events.push("limit")
          },
          edge: async () => {
            throw new Error("unexpected edge reply")
          },
        })
      },
      async (choice, failure) => {
        if (!failure.fallback || choice !== primary) return null

        events.push("engine_switch")

        return backup
      },
    )

    expect(outcome).toBe(success ? "done" : "error")
    expect(events).toEqual([
      { type: "text", delta: "partial" },
      "engine_switch",
      { type: "text", delta: success ? "answer" : "usage limit reached" },
      { type: "done" },
      ...(success ? [] : (["limit"] as const)),
    ])
  },
)

test("a stop during the account check prevents CLI dispatch", async () => {
  const stop = new AbortController()

  const result = await checkCliDispatch(stop, async () => {
    stop.abort()

    return false
  }).catch((cause: unknown) => cause)

  expect(result).toEqual(new Error("Account disabled"))
})

test("an unterminated API stream leaves partial text and a terminal error", async () => {
  const log = journal()

  expect(await apiAttempt(stream({ type: "text", delta: "partial" }), api, log)).toEqual({
    kind: "ended",
    outcome: "error",
  })
  expect(log.events).toEqual([
    { type: "text", delta: "partial" },
    { type: "error", message: "The engine stopped without finishing" },
  ])
})
