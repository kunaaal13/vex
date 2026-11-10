import { z } from "zod"

import { AccountInput } from "./account-input"

/** Bot identity validated again against the authenticated account's roster on the server. */
export const BotInput = AccountInput.extend({ botId: z.number().int().positive() })
