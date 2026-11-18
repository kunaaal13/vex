import type { BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec } from "@vex/core/sandbox/spec"
import { z } from "zod"

import {
  boxEndpoint,
  boxPath,
  callJsonOrNull,
  callVoid,
  createJson,
  type ProviderOptions,
  providerHttp,
  requireState,
} from "./http"

/**
 * Boat's pricing page is gone, so its rates are unknown: no card, and nothing places a box on it by
 * default. The wire shape below is our reading of its API, not a shape we have seen answer.
 */
export const BOAT_INFO: ProviderInfo = { id: "boat", verified: false, card: null }

const BoatBox = z.object({
  id: z.string().min(1),
  state: z.enum(["pending", "running", "paused"]),
  endpoint: z.url().nullish(),
})

type BoatBox = z.infer<typeof BoatBox>

/** Boat's answer as a status. A running box with no endpoint cannot be reached, so it fails here. */
function statusOf(box: BoatBox): BoxStatus {
  if (box.state !== "running")
    return { state: box.state === "paused" ? "suspended" : "starting", endpoint: null }

  if (!box.endpoint) throw new Error(`Boat says box ${box.id} is running but returned no endpoint`)

  return { state: "running", endpoint: boxEndpoint("Boat", box.id, box.endpoint) }
}

/** Boat over its HTTP API. Unverified: no rate we could read, and no answer we have seen. */
export function boatProvider(options: ProviderOptions): SandboxProvider {
  const http = providerHttp({ ...options, provider: "Boat", host: "api.boat.dev" })

  async function read(boxId: string): Promise<BoxStatus> {
    const answer = await callJsonOrNull(http, "GET", boxPath("/machines", boxId), BoatBox)

    return answer === null ? { state: "gone", endpoint: null } : statusOf(answer)
  }

  return {
    id: BOAT_INFO.id,

    async create(spec: BoxSpec, idempotencyKey: string) {
      const answer = await createJson(
        http,
        "/machines",
        BoatBox,
        {
          cpu: spec.size.cpu,
          memory_gb: spec.size.memoryGb,
          disk_gb: spec.size.diskGb,
          image: spec.image,
        },
        idempotencyKey,
      )

      return answer.id
    },

    async resume(boxId) {
      await callVoid(http, "POST", boxPath("/machines", boxId, "start"))
      requireState(http, boxId, await read(boxId), "running")
    },

    async suspend(boxId) {
      await callVoid(http, "POST", boxPath("/machines", boxId, "pause"))
      requireState(http, boxId, await read(boxId), "suspended")
    },

    destroy: (boxId) => callVoid(http, "DELETE", boxPath("/machines", boxId)),

    status: read,
  }
}
