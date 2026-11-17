import { expect, test } from "bun:test"

import { initialState } from "../host"
import { finalizeTurn } from "./turn-finalization"

test("failed memory settlement closes the turn as failed and releases runtime state", () => {
  let released = false
  let ended = ""
  let reported = false
  let reviewed = false

  const outcome = finalizeTurn("done", true, {
    retainClosure: () => {},
    publishPaused: () => {},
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
    retainClosure: () => {},
    publishPaused: () => {},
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
    retainClosure: () => {},
    publishPaused: () => {},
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
      retainClosure: () => {},
      publishPaused: () => {},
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

test("failed durable closure retains the settled outcome for explicit recovery", () => {
  const state = initialState()
  const cause = new Error("close failed")
  let released = false

  expect(() =>
    finalizeTurn("done", false, {
      publishPaused: () => {},
      settleMemory: () => {
        throw new Error("memory failed")
      },
      reviewMemory: () => {},
      pause: () => {
        state.pausedQueues.add(1)
      },
      reportFailure: () => {},
      release: () => {
        released = true
      },
      end: () => {
        throw cause
      },
      retainClosure: (outcome) => {
        state.pendingClosures.set(1, { turnId: 2, outcome, endedAt: 123 })
      },
    }),
  ).toThrow(cause)
  expect({ receipt: state.pendingClosures?.get(1), released }).toEqual({
    receipt: { turnId: 2, outcome: "error", endedAt: 123 },
    released: true,
  })
})

test("failed pause publication cannot replace the durable persistence cause", () => {
  const cause = new Error("private database error")
  let released = false
  let retained = false
  let observed: unknown

  try {
    finalizeTurn("done", false, {
      settleMemory: () => {},
      reviewMemory: () => {},
      pause: () => {},
      reportFailure: () => {},
      release: () => {
        released = true
      },
      end: () => {
        throw cause
      },
      retainClosure: () => {
        retained = true
      },
      publishPaused: () => {
        throw new Error("broadcast unavailable")
      },
    })
  } catch (error) {
    observed = error
  }

  expect(observed).toBe(cause)
  expect({ released, retained }).toEqual({ released: true, retained: true })
})
