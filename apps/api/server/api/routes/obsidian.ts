import { ConnectObsidianVault, ObsidianVaultAccess } from "@vex/core/plugins/obsidian"
import { errorMessage } from "@vex/core/utils/errors"
import { Hono } from "hono"
import { z } from "zod"

import { type ApiEnv, userHub, validate } from "../context"

const VaultParam = z.object({ id: z.coerce.number().int().positive() })

export const obsidian = new Hono<ApiEnv>()
  .get("/vaults", async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    return c.json(await hub.listObsidianVaults())
  })
  .post("/vaults", validate("json", ConnectObsidianVault), async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    try {
      const vault = await hub.connectObsidianVault(c.req.valid("json"))

      return c.json(vault, 201)
    } catch (cause) {
      return c.json({ error: errorMessage(cause, "Could not connect the vault.") }, 400)
    }
  })
  .patch(
    "/vaults/:id",
    validate("param", VaultParam),
    validate("json", ObsidianVaultAccess),
    async (c) => {
      const hub = await userHub(c.env, c.get("user"))

      try {
        const vault = await hub.changeObsidianVault({
          ...c.req.valid("param"),
          ...c.req.valid("json"),
        })

        return c.json(vault)
      } catch (cause) {
        return c.json({ error: errorMessage(cause, "Could not change vault access.") }, 400)
      }
    },
  )
  .delete("/vaults/:id", validate("param", VaultParam), async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    await hub.disconnectObsidianVault(c.req.valid("param"))

    return c.body(null, 204)
  })
