import { ModelFacts } from "@kriyabot/protocol/hub-socket"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads provider models within the current account. */
export const readModels = createServerFn({ method: "GET" })
  .validator(AccountInput.extend({ engineId: z.string().min(1) }))
  .handler(async ({ data }) =>
    (await accountHub(data.userId)).listModels({ engineId: data.engineId }),
  )

/** Reads capability facts for a specific model. */
export const readModelFacts = createServerFn({ method: "GET" })
  .validator(AccountInput.extend({ engineId: z.string().min(1), model: z.string() }))
  .handler(async ({ data }) => {
    const facts = await (
      await accountHub(data.userId)
    ).modelFacts({ engineId: data.engineId, model: data.model })

    return ModelFacts.nullable().parse(facts)
  })
