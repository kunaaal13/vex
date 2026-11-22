import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render } from "@testing-library/react"
import type { ApprovalCard } from "@vex/core/chat/cards"
import { reduceToolCalls } from "@vex/core/chat/tool-calls"
import type { AnswerInput } from "@vex/core/rules/schema"

import { HandoffCardView } from "./handoff-card"
import { QuestionCardView } from "./question-card"
import { SecretCardView } from "./secret-card"
import { ShowBlocks } from "./show-blocks"

Object.assign(globalThis, { customElements: window.customElements })

const { PlanCard, QuickReplies, ToolChip, ToolRun, SubagentRun } = await import("./timeline-items")

afterEach(cleanup)

const card: ApprovalCard = {
  id: "question-1",
  threadId: 1,
  turnId: 1,
  action: "ask_user",
  detail: "Which report should I prepare?",
  state: "open",
  openedSeq: 1,
  closedSeq: null,
  input: {
    question: "Which report should I prepare?",
    options: [{ label: "Weekly report", detail: "Include every project" }],
  },
}

test("question cards use an opaque compact surface and preserve the answer payload", () => {
  const answers: AnswerInput[] = []
  const view = render(<QuestionCardView card={card} onAnswer={(answer) => answers.push(answer)} />)
  const surface = view.container.querySelector(".bg-card")
  const choice = view.getByRole("button", { name: /Weekly report/ })

  expect(surface?.classList.contains("rounded-xl")).toBe(true)
  expect(surface?.className).not.toContain("shadow")
  expect(choice.className).toContain("focus-visible:focus-ring-inset")
  fireEvent.click(choice)
  expect(answers).toEqual([{ cardId: card.id, decision: "allow", reply: "Weekly report" }])
})

test("settled cards remain opaque and keep their explicit status", () => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SecretCardView
        card={{ ...card, action: "request_secret", state: "allowed" }}
        onAnswer={() => undefined}
      />
      <HandoffCardView
        card={{ ...card, action: "browser_handoff", state: "expired" }}
        onAnswer={() => undefined}
      />
    </QueryClientProvider>,
  )

  expect(view.getByText("Saved")).toBeTruthy()
  expect(view.getByText("Expired")).toBeTruthy()
  expect(view.container.querySelectorAll(".bg-card")).toHaveLength(2)
  expect(view.container.querySelector(".opacity-70")).toBeNull()
  expect(view.queryByRole("button")).toBeNull()
})

test("structured results wrap labels and keep action payloads unchanged", () => {
  const sent: string[] = []
  const label = "A long report title covering every project and every scheduled run"
  const view = render(
    <ShowBlocks
      blocks={[
        {
          type: "stats",
          stats: [
            { label, value: "123456", delta: "+12" },
            { label: "Runs", value: "2" },
          ],
        },
        { type: "list", rows: [{ label, detail: "Full details", value: "Ready" }] },
        { type: "actions", actions: [{ label }] },
      ]}
      onSend={(text) => sent.push(text)}
    />,
  )

  expect(view.container.querySelector(".truncate")).toBeNull()
  expect(view.container.querySelector("dl .bg-card")).toBeTruthy()
  const action = view.getByRole("button", { name: label })

  expect(action.className).toContain("whitespace-normal")
  fireEvent.click(action)
  expect(sent).toEqual([label])
})

test("tool disclosures retain native details and readable monospace output", () => {
  const [call] = reduceToolCalls([], {
    seq: 1,
    threadId: 1,
    turnId: 1,
    at: 100,
    event: {
      type: "tool_start",
      callId: "call-1",
      name: "Read a long report path",
      input: { path: "report.md" },
      kind: "read",
    },
  })

  if (!call) throw new Error("Tool fixture must produce a call")

  const view = render(<ToolChip call={call} />)
  const summary = view.container.querySelector("summary")
  const code = view.container.querySelector("pre")

  expect(summary?.className).not.toContain("border-b")
  expect(summary?.querySelector(".truncate")).toBeNull()
  expect(summary?.className).toContain("w-fit")
  const label = view.getByText("Read a long report path")

  expect(label.nextElementSibling?.tagName.toLowerCase()).toBe("svg")
  expect(label.nextElementSibling?.getAttribute("class")).not.toContain("ms-auto")
  expect(label.nextElementSibling?.getAttribute("class")).not.toContain("opacity-0")
  expect(code?.className).toContain("font-mono")
  expect(code?.className).toContain("text-xs")
  expect(code?.textContent).toContain("report.md")
  expect(view.container.querySelector(".animate-spin")?.getAttribute("class")).toContain(
    "motion-reduce:animate-none",
  )
})

test("plans and suggested replies share opaque surfaces without capsule corners", () => {
  const sent: string[] = []
  const view = render(
    <>
      <PlanCard
        plan={{ turnId: 1, firstSeq: 1, entries: [{ content: "Read report", status: "pending" }] }}
      />
      <QuickReplies replies={["Continue with the report"]} onSend={(text) => sent.push(text)} />
    </>,
  )
  const reply = view.getByRole("button", { name: "Continue with the report" })

  expect(view.container.querySelector(".rounded-xl.bg-card")).toBeTruthy()
  expect(reply.className).not.toContain("rounded-full")
  fireEvent.click(reply)
  expect(sent).toEqual(["Continue with the report"])
})

test("grouped and subagent disclosures use the same quiet row hierarchy", () => {
  const [call] = reduceToolCalls([], {
    seq: 1,
    threadId: 1,
    turnId: 1,
    at: 100,
    event: { type: "tool_start", callId: "call-2", name: "Read notes", input: {}, kind: "read" },
  })

  if (!call) throw new Error("Tool fixture must produce a call")

  const view = render(
    <>
      <ToolRun calls={[call]} />
      <SubagentRun
        call={{ ...call, subagent: { task: "Check every project report" } }}
        steps={new Map()}
      />
    </>,
  )

  expect(view.container.querySelectorAll("details.border-s")).toHaveLength(2)

  for (const summary of view.container.querySelectorAll("summary")) {
    expect(summary.className).toContain("text-md")
    expect(summary.className).toContain("w-fit")
    expect(summary.classList.contains("w-full")).toBe(false)
    expect(summary.className).not.toContain("border-b")
  }
})
