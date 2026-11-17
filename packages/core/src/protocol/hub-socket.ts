import { z } from "zod"

/** The hub tells open pages the setup changed elsewhere (Vector made a change): refetch it. */
export const SetupChangedMessage = z.object({ type: z.literal("setup-changed") })

export type SetupChangedMessage = z.infer<typeof SetupChangedMessage>
