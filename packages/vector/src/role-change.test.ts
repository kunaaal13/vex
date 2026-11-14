import { expect, test } from "bun:test"

import { roleChangeOf } from "./role-change"

const bot = { id: 3, name: "Newsy", role: "You send a morning briefing." }

test("a new role records the text before and after", () => {
  expect(roleChangeOf(bot, { role: "You send an evening briefing." })).toEqual({
    botId: 3,
    bot: "Newsy",
    before: "You send a morning briefing.",
    after: "You send an evening briefing.",
  })
})

test("a rename in the same call names the bot by its new name", () => {
  expect(roleChangeOf(bot, { name: "Evening", role: "New role" })?.bot).toBe("Evening")
})

test("no role, or the same role, is no change", () => {
  expect(roleChangeOf(bot, { name: "Evening" })).toBeNull()
  expect(roleChangeOf(bot, { role: bot.role })).toBeNull()
})
