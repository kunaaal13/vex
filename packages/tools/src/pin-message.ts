import type { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { z } from "zod"

/** The rule key of `pin_message` ("pins" in a bot's tool rules). */
export const PINS_ACTION_CLASS = "pins"

/** What `pin_message` takes: words from the message to pin, or nothing for the user's latest. */
export const PinMessageInput = z.object({
  quote: z.string().trim().max(300).optional(),
})

export type PinMessageInput = z.infer<typeof PinMessageInput>

/**
 * Pins a message of this chat to the chat header's pin list, which spans every chat of the bot.
 * Allowed by default: it only marks a message, and the user can unpin it.
 */
export const PIN_MESSAGE: ToolDef = {
  name: "pin_message",
  description:
    "Pin a message of this chat so the user finds it again from the pin list in the chat header (a booking reference, a decision, a result worth keeping). Pass quote, a few words copied exactly from the message, to pin that message (yours or the user's); leave it out to pin the user's latest message. Pin only what the user will want to come back to, at most once per message.",
  inputSchema: {
    type: "object",
    properties: {
      quote: {
        type: "string",
        description: "A few words copied exactly from the message to pin",
      },
    },
    additionalProperties: false,
  },
  effect: "write",
  actionClass: PINS_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}
