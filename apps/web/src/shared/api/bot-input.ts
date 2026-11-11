import { z } from "zod"

import { AccountInput } from "./account-input"

/** Bot identity; the server scopes it to the authenticated account through the DO name. */
export const BotInput = AccountInput.extend({ botId: z.number().int().positive() })
