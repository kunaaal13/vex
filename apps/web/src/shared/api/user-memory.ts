import type { WriteUserMemoryInput } from "@kriyabot/protocol/hub-socket"

import { api, readJson } from "./api-client"

export type { UserMemory, WriteUserMemoryResult } from "../../../server/api/reads"

/** Saves USER.md only if it is still the version the editor loaded (`expectedUpdatedAt`). */
export function writeUserMemory(input: WriteUserMemoryInput) {
  return readJson(api.v1["user-memory"].$put({ json: input }))
}
