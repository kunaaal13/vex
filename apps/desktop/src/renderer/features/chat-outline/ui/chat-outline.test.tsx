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

test("the peek gives its reply full width and preserves bookmark actions", async () => {
  const question = {
    ...ask(1),
    text: "A longer question that can wrap without pushing the bookmark away",
  }
  const reply: ChatMessage = {
    ...ask(1),
    role: "assistant",
    text: "A useful reply preview spans two lines rather than losing its context in a single truncated line.",
    firstSeq: 4,
    lastSeq: 4,
  }
  const messages = [question, reply]
  const toggles: number[] = []

  render(
    <ChatOutline
      outline={messages}
      shown={messages}
      turnTimes={NO_TIMES}
      scroller={createRef<HTMLElement>()}
      atEnd
      onTogglePin={(seq) => toggles.push(seq)}
      onJump={ignore}
      onLoadThrough={async () => true}
    />,
  )
  const mark = screen.getByRole("button", { name: `Jump to: ${question.text}` })

  fireEvent.click(mark)
  const popup = await screen.findByRole("dialog", { name: "Message preview" })

  expect(popup.className).toContain("p-3")
  expect(popup.className).toContain("rounded-lg")
  expect(popup.className).toContain("shadow-sm!")
  const preview = screen.getByText(reply.text)

  expect(preview.className).toContain("line-clamp-2")
  expect(preview.className).not.toContain("truncate")
  expect(preview.parentElement === popup).toBe(true)
  const bookmark = screen.getByRole("button", { name: "Bookmark message" })

  expect(bookmark.getAttribute("aria-pressed")).toBe("false")
  fireEvent.click(bookmark)
  expect(toggles).toEqual([question.firstSeq])
  fireEvent.keyDown(mark, { key: "b" })
  expect(toggles).toEqual([question.firstSeq, question.firstSeq])
})

test("a short rail keeps compact contiguous targets instead of spreading its marks", () => {
  render(outline(held, held))
  const rail = screen.getByRole("toolbar", { name: "Conversation outline" })
  const first = screen.getByRole("button", { name: "Jump to: Question 4" })
  const second = screen.getByRole("button", { name: "Jump to: Question 5" })

  expect(rail.style.height).toBe("40px")
  expect(first.style.top).toBe("10px")
  expect(second.style.top).toBe("30px")
  expect(first.style.height).toBe("20px")
  expect(second.style.height).toBe("20px")
  expect(first.querySelector("span")?.className).toContain("w-6")
})

test("compact rail spacing keeps long outlines virtualized and keyboard destinations reachable", async () => {
  const many = Array.from({ length: 100 }, (_, index) => ask(index + 1))

  render(outline(many, many))
  const rail = screen.getByRole("toolbar", { name: "Conversation outline" })

  expect(rail.querySelectorAll("button").length).toBeLessThan(many.length)
  await act(async () => {
    fireEvent.keyDown(rail, { key: "End" })
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const last = screen.getByRole("button", { name: "Jump to: Question 100" })

  expect(last.tabIndex).toBe(0)
  expect(last.style.top).toBe("1990px")
  expect(document.activeElement === last).toBe(true)
  await act(async () => {
    fireEvent.keyDown(rail, { key: "Home" })
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const first = screen.getByRole("button", { name: "Jump to: Question 1" })

  expect(first.tabIndex).toBe(0)
  expect(document.activeElement === first).toBe(true)
})
