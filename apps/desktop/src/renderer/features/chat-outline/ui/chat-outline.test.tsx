import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ChatMessage } from "@vex/core/chat/messages"
import { createRef } from "react"

import { ChatOutline } from "./chat-outline"

afterEach(cleanup)

const NO_TIMES: readonly [] = []
const ignore = () => undefined

/** A user question of `turnId`, as the transcript and the outline both hold it. */
function ask(turnId: number): ChatMessage {
  const seq = turnId * 3

  return {
    threadId: 1,
    turnId,
    role: "user",
    text: `Question ${turnId}`,
    status: "done",
    firstSeq: seq,
    lastSeq: seq,
  }
}

/** The rail over a transcript showing `shown`, listing `all`. */
function outline(
  shown: readonly ChatMessage[],
  all: readonly ChatMessage[],
  onOpen: () => void = ignore,
) {
  const scroller = createRef<HTMLElement>()

  return (
    <ChatOutline
      outline={all}
      shown={shown}
      turnTimes={NO_TIMES}
      scroller={scroller}
      atEnd
      onTogglePin={ignore}
      onJump={ignore}
      onLoadThrough={async () => true}
      onOpen={onOpen}
    />
  )
}

const held = [4, 5].map(ask)

test("reaching for the rail asks for the outline, by pointer or by keyboard", () => {
  let opened = 0
  const onOpen = () => {
    opened += 1
  }

  render(outline(held, held, onOpen))

  const rail = screen.getByRole("toolbar", { name: "Conversation outline" })

  fireEvent.pointerEnter(rail)
  expect(opened).toBe(1)
  act(() => screen.getByRole("button", { name: "Jump to: Question 5" }).focus())
  expect(opened).toBe(2)
})

test("turns the outline reads in above keep keyboard focus on the same bar", () => {
  const view = render(outline(held, held))

  act(() => screen.getByRole("button", { name: "Jump to: Question 4" }).focus())
  view.rerender(outline(held, [1, 2, 3, 4, 5].map(ask)))

  // The roving tab stop stays on the bar that had focus, now three places further down.
  expect(screen.getByRole("button", { name: "Jump to: Question 4" }).tabIndex).toBe(0)
  expect(screen.getByRole("button", { name: "Jump to: Question 1" }).tabIndex).toBe(-1)
})

const listed = [1, 2, 3, 4, 5].map(ask)

test("a mark for a turn the transcript no longer holds asks the chat to load that turn", async () => {
  const scroller = createRef<HTMLElement>()

  scroller.current = document.createElement("section")
  const loads: number[] = []
  let releases = 0

  render(
    <ChatOutline
      outline={listed}
      shown={held}
      turnTimes={NO_TIMES}
      scroller={scroller}
      atEnd
      onTogglePin={ignore}
      onJump={() => {
        releases += 1
      }}
      onLoadThrough={async (turnId) => {
        loads.push(turnId)

        return true
      }}
    />,
  )

  // Turn 2 was trimmed out of the transcript; the outline still lists it.
  await act(async () => screen.getByRole("button", { name: "Jump to: Question 2" }).click())
  expect(releases).toBe(1)
  expect(loads).toEqual([2])
})
