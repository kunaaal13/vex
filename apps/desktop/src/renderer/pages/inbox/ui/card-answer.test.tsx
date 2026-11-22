import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, render } from "@testing-library/react"
import { ASK_USER } from "@vex/core/tools/ask-user"

import { CardAnswer } from "./card-answer"

afterEach(cleanup)

test("non-question cards never offer an approval control in the Inbox", () => {
  for (const action of ["request_secret", "browser_handoff", "shell", "unknown"]) {
    const view = render(
      <CardAnswer
        card={{ id: action, action, detail: "Review in chat" }}
        busy={false}
        onAnswer={mock()}
      />,
    )

    expect(view.container.textContent).toBe("")
    expect(view.queryByRole("button")).toBeNull()
    view.unmount()
  }
})

test("question choices keep their answer payload and pending state", () => {
  const onAnswer = mock()
  const card = {
    id: "question-1",
    action: ASK_USER.name,
    detail: "Which branch?",
    choices: { options: [{ label: "Main" }], allowOther: false },
  }
  const view = render(<CardAnswer card={card} busy={false} onAnswer={onAnswer} />)

  fireEvent.click(view.getByRole("button", { name: "Main" }))
  expect(onAnswer).toHaveBeenCalledWith({ cardId: "question-1", decision: "allow", reply: "Main" })
  fireEvent.click(view.getByRole("button", { name: "Skip" }))
  expect(onAnswer).toHaveBeenLastCalledWith({ cardId: "question-1", decision: "deny" })

  view.rerender(<CardAnswer card={card} busy onAnswer={onAnswer} />)
  expect(view.getByRole("button", { name: "Main" })).toHaveProperty("disabled", true)
  expect(view.getByRole("button", { name: "Skip" })).toHaveProperty("disabled", true)
})
