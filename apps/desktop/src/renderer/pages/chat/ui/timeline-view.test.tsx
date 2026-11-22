import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import { Bot } from "@vex/core/bots/schema"
import type { ChatMessage } from "@vex/core/chat/messages"

import { BotConnectionProvider } from "@/shared/api/bot-connection"
import { renderPage } from "@/tests/app-harness"
import { TestBotSocket } from "@/tests/bot-socket"

Object.assign(globalThis, { customElements: window.customElements })

const { Timeline } = await import("./timeline-view")

afterEach(cleanup)

const bot = Bot.parse({
  id: 1,
  name: "Release assistant",
  role: "Prepare releases",
  avatar: { kind: "orb", preset: "vector", finish: "stock" },
  engineId: "claude-code",
  model: "default",
  createdAt: 0,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  starterPrompts: [],
  kind: "bot",
})
const user: ChatMessage = {
  threadId: 1,
  turnId: 1,
  role: "user",
  text: "Prepare the release notes",
  status: "done",
  firstSeq: 1,
  lastSeq: 1,
}
const reply: ChatMessage = {
  ...user,
  role: "assistant",
  text: "The release notes are ready.",
  firstSeq: 2,
  lastSeq: 2,
}
const noMessages: ChatMessage[] = []
const noPins = new Set<number>()
const socket = new TestBotSocket()
const connect = () => socket
const ignore = () => undefined
const done = async () => undefined
const noDetail = async () => {
  throw new Error("This transcript must not load tool details")
}

async function renderTranscript(messages: ChatMessage[], streaming: ChatMessage | null = null) {
  const edited: ChatMessage[] = []
  const pinned: number[] = []

  const view = await renderPage(() => (
    <BotConnectionProvider userId="alice" connect={connect}>
      <Timeline
        bot={bot}
        threadId={1}
        busy={streaming !== null}
        messages={messages}
        settled={streaming ? noMessages : messages}
        streaming={streaming}
        toolCalls={[]}
        turnTimes={[]}
        plans={[]}
        cards={[]}
        toolDetail={noDetail}
        answer={done}
        stop={done}
        onSend={ignore}
        onSaveSkill={ignore}
        onRetry={ignore}
        onEdit={(message) => edited.push(message)}
        changes={[]}
        onOpenChanges={ignore}
        switches={[]}
        pinned={noPins}
        onTogglePin={(seq) => pinned.push(seq)}
        notes={[]}
      />
    </BotConnectionProvider>
  ))

  return { ...view, edited, pinned }
}

test("user messages have a dedicated opaque theme surface and discoverable edit and pin actions", async () => {
  const view = await renderTranscript([user, reply])
  const row = view.container.querySelector<HTMLElement>('[data-message-seq="1"]')

  expect(row).not.toBeNull()

  if (!row) throw new Error("The user message was not rendered")

  const bubble = row.querySelector(".rounded-ee-md")
  const edit = within(row).getByRole("button", { name: "Edit and resend in a new branch" })
  const pin = within(row).getByRole("button", { name: "Pin message" })

  expect(within(row).getByText("You")).toBeDefined()
  expect(bubble?.className).toContain("bg-background")
  expect(bubble?.className).toContain("var(--user-message)")
  expect(bubble?.classList.contains("border")).toBe(false)
  expect(bubble?.className).not.toContain("shadow")
  expect(pin.className).toContain("opacity-100")
  expect(pin.className).toContain("pointer-coarse:size-11")
  fireEvent.click(edit)
  fireEvent.click(pin)
  expect(view.edited).toEqual([user])
  expect(view.pinned).toEqual([1])
  expect(screen.getByText(bot.name)).toBeDefined()
})

test("a streaming reply retains its identity and does not expose settled pin actions", async () => {
  const streaming: ChatMessage = { ...reply, status: "streaming" }
  const view = await renderTranscript([streaming], streaming)
  const row = view.container.querySelector<HTMLElement>('[data-message-seq="2"]')

  expect(row).not.toBeNull()

  if (!row) throw new Error("The streaming reply was not rendered")

  expect(within(row).getByText(bot.name)).toBeDefined()
  expect(within(row).queryByRole("button", { name: "Pin message" })).toBeNull()
  expect(row.className).not.toContain("border")
})
