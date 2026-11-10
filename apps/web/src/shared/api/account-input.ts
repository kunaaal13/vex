import { z } from "zod"

/** Expected account identity; the server verifies it against its authenticated session. */
export const AccountInput = z.object({ userId: z.string().min(1) })
