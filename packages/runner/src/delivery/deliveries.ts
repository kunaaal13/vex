import { readFile, rename, writeFile } from "node:fs/promises"

import { type DeliveryLog, rememberDelivery } from "@vex/core/engines/delivery"
import { z } from "zod"

const DeliveryIds = z.array(z.string())

/**
 * The runner's `DeliveryLog`: the latest prompted delivery ids in a JSON file, so a runner that
 * restarted mid-turn still knows which prompts it had sent when the hub hands the turn over again.
 * A missing or unreadable file counts as empty.
 */
export function fileDeliveryLog(path: string): DeliveryLog {
  const read = async (): Promise<string[]> => {
    const text = await readFile(path, "utf8").catch(() => "[]")

    try {
      return DeliveryIds.catch([]).parse(JSON.parse(text))
    } catch {
      return []
    }
  }

  return {
    prompted: async (deliveryId) => (await read()).includes(deliveryId),
    markPrompted: async (deliveryId) => {
      const next = rememberDelivery(await read(), deliveryId)
      const temporary = `${path}.tmp`

      // Write then rename, so a crash mid-write never leaves half a file.
      await writeFile(temporary, JSON.stringify(next))
      await rename(temporary, path)
    },
  }
}
