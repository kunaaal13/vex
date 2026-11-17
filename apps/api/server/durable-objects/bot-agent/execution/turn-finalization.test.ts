import { expect, test } from "bun:test"

import { finalizeTurn } from "./turn-finalization"

test("failed memory settlement closes the turn as failed and releases runtime state", () => {
  let released = false
  let ended = ""
  let reported = false
  let reviewed = false

  const outcome = finalizeTurn("done", true, {
    settleMemory: () => {
      throw new Error("storage unavailable")
    },
    reviewMemory: () => {
      reviewed = true
    },
    pause: () => {},
    reportFailure: () => {
      reported = true
    },
    release: () => {
      released = true
    },
    end: (status) => {
      ended = status
    },
  })

  expect({ outcome, released, ended, reported, reviewed }).toEqual({
    outcome: "error",
    released: true,
    ended: "error",
    reported: true,
    reviewed: false,
  })
})

test("failed reporting still pauses and closes the turn, then permits caller continuation", () => {
  let released = false
  let paused = false
  let ended = ""
  let continued = false

  const outcome = finalizeTurn("done", true, {
    settleMemory: () => {
      throw new Error("storage unavailable")
    },
    reviewMemory: () => {},
    pause: () => {
      paused = true
    },
    reportFailure: () => {
      throw new Error("event store unavailable")
    },
    release: () => {
      released = true
    },
    end: (status) => {
      ended = status
    },
  })

  continued = true
  expect({ outcome, paused, released, ended, continued }).toEqual({
    outcome: "error",
    paused: true,
    released: true,
    ended: "error",
    continued: true,
  })
})

test("clean settlement preserves the successful turn outcome", () => {
  let reviewed = false
  let ended = ""
  const outcome = finalizeTurn("done", true, {
    settleMemory: () => {},
    reviewMemory: () => {
      reviewed = true
    },
    pause: () => {},
    reportFailure: () => {
      throw new Error("unexpected failure")
    },
    release: () => {},
    end: (status) => {
      ended = status
    },
  })

  expect({ outcome, reviewed, ended }).toEqual({ outcome: "done", reviewed: true, ended: "done" })
})

test("durable closure failure pauses and releases the turn without success continuation", () => {
  let released = false
  let paused = false
  let continued = false

  expect(() => {
    finalizeTurn("done", false, {
      settleMemory: () => {},
      reviewMemory: () => {},
      pause: () => {
        paused = true
      },
      reportFailure: () => {},
      release: () => {
        released = true
      },
      end: () => {
        throw new Error("could not close durable turn")
      },
    })
    continued = true
  }).toThrow("could not close durable turn")
  expect({ paused, released, continued }).toEqual({
    paused: true,
    released: true,
    continued: false,
  })
})
