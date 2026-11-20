import { queryOptions } from "@tanstack/react-query"
import {
  type ConnectObsidianVault,
  ObsidianVault,
  type ObsidianVaultAccess,
} from "@vex/core/plugins/obsidian"

import { api, readJson } from "@/shared/api/api-client"

const vaults = api.obsidian.vaults

export const obsidianVaultsKey = (userId: string) => ["account", userId, "obsidianVaults"] as const

export function obsidianVaultsQuery(userId: string) {
  return queryOptions({
    queryKey: obsidianVaultsKey(userId),
    queryFn: ({ signal }) => readJson(vaults.$get({}, { init: { signal } })),
  })
}

export function connectVault(json: ConnectObsidianVault) {
  return readJson<unknown>(vaults.$post({ json })).then((body) => ObsidianVault.parse(body))
}

export function updateVault(id: number, json: ObsidianVaultAccess) {
  return readJson<unknown>(vaults[":id"].$patch({ param: { id: String(id) }, json })).then((body) =>
    ObsidianVault.parse(body),
  )
}

export async function disconnectVault(id: number): Promise<void> {
  const response = await vaults[":id"].$delete({ param: { id: String(id) } })

  if (!response.ok) await readJson(Promise.resolve(response))
}
