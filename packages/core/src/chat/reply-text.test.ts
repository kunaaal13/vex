import { describe, expect, test } from "bun:test"

import { isMachineOutput, showableText } from "./reply-text"

/** Every chunk through the same holding rule, as a stream would. */
function streamSpeech(...chunks: string[]): string {
  let held = ""
  let shown = ""

  for (const chunk of chunks) {
    const step = showableText(held, chunk)

    held = step.held
    shown += step.show
  }

  return isMachineOutput(held) ? shown : shown + held
}

describe("isMachineOutput", () => {
  test("a tool call streamed as text is machine output, whole or cut off", () => {
    expect(isMachineOutput('{ "question": "When?", "options": [{"label": "6 PM"}] }')).toBe(true)
    expect(
      isMachineOutput('{ "question": "When?", "options": [ {"label": "6 PM", "detail": "'),
    ).toBe(true)
  })

  test("words are words, even when they open with a brace or carry an example literal", () => {
    expect(isMachineOutput("Saved the skill, and it is yours now.")).toBe(false)
    expect(isMachineOutput("{Hello} here is what I found")).toBe(false)
    expect(isMachineOutput('Here is the body: {"to": "alice"}')).toBe(false)
    expect(isMachineOutput("")).toBe(false)
  })
})

describe("showableText", () => {
  test("holds a literal until it closes, then drops all of it", () => {
    expect(streamSpeech('{"que', 'stion": "When?"', "}")).toBe("")
  })

  test("streams words straight through", () => {
    expect(streamSpeech("Saved ", "the skill.")).toBe("Saved the skill.")
  })

  test("shows the words that follow a literal, and not the literal", () => {
    expect(streamSpeech('{"a": 1}', " Done.")).toBe("Done.")
  })
})
