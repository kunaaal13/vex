import type { WriteUserMemoryInput } from "@vex/core/protocol/hub-socket"

import { api, readJson } from "./api-client"

export type { UserMemory, WriteUserMemoryResult } from "@vex/api/types"

/** Saves USER.md only if it is still the version the editor loaded (`expectedUpdatedAt`). */
export function writeUserMemory(input: WriteUserMemoryInput) {
  return readJson(api.v1["user-memory"].$put({ json: input }))
}
