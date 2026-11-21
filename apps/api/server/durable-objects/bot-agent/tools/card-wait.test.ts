import { expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"

import { scheduleCardWait, waitForCard } from "./card-wait"

test("a failed card schedule expires the card and removes its waiter", async () => {
  let waiting = false
  let expired = false

  const answer = waitForCard<string>({
    register: () => {
      waiting = true
    },
    schedule: async () => {
      throw new Error("scheduler unavailable")
    },
    expire: () => {
      expired = true
    },
    remove: () => {
      waiting = false
    },
  })

  const failure = await answer.catch((cause) => errorMessage(cause, "unexpected failure"))

  expect(failure).toBe("scheduler unavailable")
  expect({ waiting, expired }).toEqual({ waiting: false, expired: true })
})

test("a waiter is removed even if expiring its failed setup also fails", async () => {
  let waiting = false
  const answer = waitForCard<string>({
    register: () => {
      waiting = true
    },
    schedule: async () => {
      throw new Error("scheduler unavailable")
    },
    expire: () => {
      throw new Error("event store unavailable")
    },
    remove: () => {
      waiting = false
    },
  })

  const failure = await answer.catch((cause) => errorMessage(cause, "unexpected failure"))

  expect(failure).toBe("event store unavailable")
  expect(waiting).toBe(false)
})

test("an answer arriving during scheduling is preserved and removes its waiter", async () => {
  let waiting = false
  let expired = false
  const answer = await waitForCard<string>({
    register: (resolve) => {
      waiting = true
      resolve("allow")
    },
    schedule: async () => {},
    expire: () => {
      expired = true
    },
    remove: () => {
      waiting = false
    },
  })

  expect({ answer, waiting, expired }).toEqual({ answer: "allow", waiting: false, expired: false })
})

test("Stop removes the waiter during a stuck alarm and does not launch a reminder or notice", async () => {
  const stop = new AbortController()
  const expiry = Promise.withResolvers<void>()
  const scheduling = Promise.withResolvers<void>()
  const scheduleDone = Promise.withResolvers<void>()
  const steps: string[] = []
  let waiting = false
  const answer = waitForCard<string>(
    {
      register: () => {
        waiting = true
      },
      schedule: () =>
        scheduleCardWait(stop.signal, {
          expiryAlarm: () => {
            steps.push("expiry alarm")
            scheduling.resolve()

            return expiry.promise
          },
          open: () => true,
          reminderAlarm: async () => {
            steps.push("reminder")
          },
          announce: () => {
            steps.push("notice")
          },
        }).finally(() => scheduleDone.resolve()),
      expire: () => {
        steps.push("attempted expiry")

        throw new Error("store unavailable")
      },
      remove: () => {
        waiting = false
      },
    },
    stop.signal,
  ).catch((cause: unknown) => cause)

  await scheduling.promise
  stop.abort()

  expect(await answer).toEqual(new Error("This turn stopped while waiting for the card."))
  expect(waiting).toBe(false)
  expiry.resolve()
  await scheduleDone.promise
  expect(steps).toEqual(["expiry alarm", "attempted expiry"])
})
