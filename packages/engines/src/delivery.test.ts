import { describe, expect, test } from "bun:test"

import { deliveryIdOf, promptInHistory, rememberDelivery, ReplayedPrompts } from "./delivery"

describe("deliveryIdOf", () => {
  test("names the bot, the turn and the message", () => {
    expect(deliveryIdOf(3, 41, "c-9")).toBe("3:41:c-9")
    expect(deliveryIdOf(3, 41, null)).toBe("3:41:")
  })
})

describe("rememberDelivery", () => {
  test("keeps the newest ids, each once", () => {
    expect(rememberDelivery(["a", "b"], "a", 3)).toEqual(["b", "a"])
    expect(rememberDelivery(["a", "b", "c"], "d", 3)).toEqual(["b", "c", "d"])
  })
})

describe("ReplayedPrompts", () => {
  test("joins a prompt's chunks and splits prompts at other updates", () => {
    const prompts = new ReplayedPrompts()

    prompts.add("user_message_chunk", "Plan the ")
    prompts.add("user_message_chunk", "trip")
    prompts.add("agent_message_chunk", null)
    prompts.add("user_message_chunk", "Book it")

    expect(prompts.texts()).toEqual(["Plan the trip", "Book it"])
  })
})

describe("promptInHistory", () => {
  test("the prompt among the session's latest ones means it ran", () => {
    expect(promptInHistory(["Hi", "Book the\n\nhotel  [Monday]"], "Book the hotel [Monday]")).toBe(
      true,
    )
  })

  test("a new session's first prompt carries the persona before the message", () => {
    expect(promptInHistory(["You are Ada.\n\nBook the hotel"], "Book the hotel")).toBe(true)
  })

  test("a session that never got it, or only long ago, did not run it", () => {
    expect(promptInHistory(["Plan the trip"], "Book the hotel")).toBe(false)
    expect(promptInHistory(["Book the hotel", "a", "b", "c"], "Book the hotel")).toBe(false)
    expect(promptInHistory([], "Book the hotel")).toBe(false)
  })
})
