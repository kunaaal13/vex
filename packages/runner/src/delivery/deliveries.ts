import { readFile, rename, writeFile } from "node:fs/promises"

import { type DeliveryLog, rememberDelivery } from "@vex/core/engines/delivery"
import { isObject } from "@vex/core/utils/guards"
import { z } from "zod"

const DeliveryIds = z.array(z.string())

/**
 * The runner's `DeliveryLog`: the latest prompted delivery ids in a JSON file, so a runner that
 * restarted mid-turn still knows which prompts it had sent when the hub hands the turn over again.
 * Only a missing file starts empty; an unreadable or invalid ledger cannot rule out a prior prompt.
 */
export function fileDeliveryLog(path: string): DeliveryLog {
  const read = async (): Promise<string[]> => {
    const text = await readFile(path, "utf8").catch((cause: unknown) => {
      if (isObject(cause) && cause.code === "ENOENT") return "[]"

      throw cause
    })

    try {
      return DeliveryIds.parse(JSON.parse(text))
    } catch {
      throw new Error("Invalid runner delivery log")
    }
  }

  let pending = Promise.resolve()

  const record = async (deliveryId: string) => {
    await pending

    const next = rememberDelivery(await read(), deliveryId)
    const temporary = `${path}.tmp`

    // Write then rename, so a crash mid-write never leaves half a file.
    await writeFile(temporary, JSON.stringify(next))
    await rename(temporary, path)
  }

  return {
    prompted: async (deliveryId) => {
      await pending

      return (await read()).includes(deliveryId)
    },
    markPrompted: (deliveryId) => {
      const write = record(deliveryId)

      // Report this failure to its caller without blocking later attempts.
      pending = write.catch(() => {})

      return write
    },
  }
}
