import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { Bot } from "@vex/core/bots/schema"
import { ThreadSummary } from "@vex/core/chat/schema"
import { Project } from "@vex/core/projects/schema"

import type { BotThreads } from "@/shared/api/bot-threads"
import { SidebarProvider } from "@/shared/ui/sidebar"
import { renderPage } from "@/tests/app-harness"

import { ChatHeader } from "./chat-header"

afterEach(cleanup)

const bot = Bot.parse({
  id: 1,
  name: "Research assistant",
  role: "Research",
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
const thread = ThreadSummary.parse({
  id: 1,
  title: "Compare the migration options and summarize the remaining compatibility risks",
  createdAt: 0,
  lastAt: 0,
})
const project = Project.parse({
  id: 3,
  name: "A project with a long descriptive name",
  runnerId: "local",
  path: "/project",
  defaultBranch: null,
  setupCommand: null,
  pinned: false,
  archived: false,
  createdAt: 0,
})

async function unused(): Promise<never> {
  throw new Error("This header interaction must not call another chat command")
}

function renderHeader({
  current = thread,
  workspace = project,
  busy = false,
  create = async () => thread,
}: {
  current?: ThreadSummary
  workspace?: Project | null
  busy?: boolean
  create?: () => Promise<ThreadSummary>
} = {}) {
  const chats: BotThreads = {
    threads: [current],
    error: null,
    retry: unused,
    create,
    rename: unused,
    branch: unused,
    openSide: unused,
    bringBack: unused,
    archive: unused,
    setProject: unused,
    setRunner: unused,
    removeWorktree: unused,
  }

  return renderPage(() => (
    <SidebarProvider>
      <ChatHeader
        bot={bot}
        thread={current}
        chats={chats}
        project={workspace ?? undefined}
        busy={busy}
        activity="Reading project files"
        changedFiles={0}
        onReviewChanges={null}
        bringingBack={false}
        onBringBack={() => undefined}
        reopenSide={undefined}
        onOpenSide={() => undefined}
        advanced={false}
        onOpenPin={() => undefined}
      />
    </SidebarProvider>
  ))
}

test("the conversation owns the heading while project and bot remain quiet context", async () => {
  await renderHeader()

  const heading = screen.getByRole("heading", { level: 1 })
  const switcher = within(heading).getByRole("button", { name: `Switch chat: ${thread.title}` })

  expect(switcher.getAttribute("title")).toBe(thread.title)
  expect(switcher.getAttribute("aria-haspopup")).toBe("dialog")
  expect(switcher.getAttribute("aria-expanded")).toBe("false")
  expect(switcher.classList.contains("max-w-full")).toBe(true)
  expect(within(heading).queryByText(bot.name)).toBeNull()
  const navigation = screen.getByRole("navigation", { name: "Chat" })
  const context = navigation.nextElementSibling
  const projectLink = screen.getByRole("link", { name: project.name })

  expect(within(navigation).queryByText(bot.name)).toBeNull()
  expect(context?.contains(screen.getByText(bot.name))).toBe(true)
  expect(context?.contains(projectLink)).toBe(true)
  expect(context?.classList.contains("max-w-[min(20rem,30%)]")).toBe(true)
  expect(context?.classList.contains("hidden")).toBe(true)
  expect(context?.classList.contains("md:flex")).toBe(true)
  expect(context?.nextElementSibling).toBe(screen.getByRole("button", { name: "New chat" }))
  expect(projectLink.getAttribute("href")).toBe("/projects/3")
  expect(screen.queryByText("/")).toBeNull()
  expect(screen.getByRole("button", { name: "More chat actions" }).textContent).toBe("")
  expect(screen.getByRole("button", { name: "New chat" }).textContent).toBe("")
})

test("an untitled chat retains its switcher and readable running status without a project", async () => {
  await renderHeader({ current: { ...thread, title: null }, workspace: null, busy: true })

  expect(screen.getByRole("button", { name: "Switch chat: New chat" })).toBeDefined()
  expect(screen.getByRole("status").textContent).toBe("Reading project files")
  expect(screen.getByRole("banner").classList.contains("transition-[padding]")).toBe(true)
})

test("the compact new-chat action still creates a chat and navigates to it", async () => {
  let created = 0
  const { router } = await renderHeader({
    create: async () => {
      created += 1

      return { ...thread, id: 42 }
    },
  })
  const action = screen.getByRole("button", { name: "New chat" })

  action.focus()
  expect(document.activeElement).toBe(action)
  fireEvent.click(action)

  await waitFor(() => expect(router.state.location.pathname).toBe("/bots/1"))
  expect(created).toBe(1)
  expect(router.state.location.search).toEqual({ thread: 42 })
})
