import { type DeliveryLog, rememberDelivery } from "@vex/core/engines/delivery"
import { z } from "zod"

const DELIVERIES_KEY = "prompted-deliveries"

/** Durable prompt receipts prevent blindly repeating ambiguous CLI delivery after restart. */
export function sandboxDeliveries(storage: Pick<DurableObjectStorage, "get" | "put">): DeliveryLog {
  const read = async () =>
    z
      .array(z.string())
      .catch([])
      .parse((await storage.get(DELIVERIES_KEY)) ?? [])

  return {
    prompted: async (deliveryId) => (await read()).includes(deliveryId),
    markPrompted: async (deliveryId) => {
      await storage.put(DELIVERIES_KEY, rememberDelivery(await read(), deliveryId))
    },
  }
}
