import { lazy } from "react"

/**
 * A call that rewrote the bot's own instructions, with a small diff behind View. The diff viewer
 * is a few hundred kilobytes, so it arrives when the line is drawn rather than with the chat.
 */
export const RoleChangeLine = lazy(() =>
  import("./ui/role-change-line").then((module) => ({ default: module.RoleChangeLine })),
)
