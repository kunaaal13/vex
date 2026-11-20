import {
  type ConnectObsidianVault,
  ObsidianVault,
  ObsidianVaultAccess,
  ObsidianVaultId,
} from "@vex/core/plugins/obsidian"
import { z } from "zod"

const KEY = "obsidian-vaults"
const MAX_VAULTS = 20
const State = z.object({
  nextId: ObsidianVaultId,
  vaults: z.array(ObsidianVault).max(MAX_VAULTS),
})

export const ChangeObsidianVault = ObsidianVaultAccess.extend({ id: ObsidianVaultId })
export const DisconnectObsidianVault = z.object({ id: ObsidianVaultId })
export const ObsidianBotInput = z.object({ botId: z.int().positive() })

function state(storage: DurableObjectStorage) {
  return State.parse(storage.kv.get(KEY) ?? { nextId: 1, vaults: [] })
}

export function obsidianVaults(storage: DurableObjectStorage): ObsidianVault[] {
  return state(storage).vaults
}

export function saveObsidianVault(
  storage: DurableObjectStorage,
  input: ConnectObsidianVault,
  path: ConnectObsidianVault["path"],
): ObsidianVault {
  return storage.transactionSync(() => {
    const stored = state(storage)

    if (stored.vaults.length >= MAX_VAULTS) throw new Error("You have reached the vault limit.")

    if (stored.vaults.some((vault) => vault.runnerId === input.runnerId && vault.path === path)) {
      throw new Error("This vault is already connected.")
    }

    const vault = { ...input, path, id: stored.nextId }

    storage.kv.put(KEY, { nextId: stored.nextId + 1, vaults: [...stored.vaults, vault] })

    return vault
  })
}

export function changeObsidianVault(
  storage: DurableObjectStorage,
  input: z.infer<typeof ChangeObsidianVault>,
): ObsidianVault {
  return storage.transactionSync(() => {
    const stored = state(storage)
    const previous = stored.vaults.find((vault) => vault.id === input.id)

    if (!previous) throw new Error("Vault not found.")

    const next = { ...previous, botIds: input.botIds, writable: input.writable }

    storage.kv.put(KEY, {
      ...stored,
      vaults: stored.vaults.map((vault) => (vault.id === next.id ? next : vault)),
    })

    return next
  })
}

export function disconnectObsidianVault(
  storage: DurableObjectStorage,
  id: z.infer<typeof ObsidianVaultId>,
): void {
  storage.transactionSync(() => {
    const stored = state(storage)

    storage.kv.put(KEY, { ...stored, vaults: stored.vaults.filter((vault) => vault.id !== id) })
  })
}

/** Drops access in the bot deletion transaction, before SQLite can reuse its ID. */
export function dropObsidianBot(storage: DurableObjectStorage, botId: number): void {
  const stored = state(storage)

  if (!stored.vaults.some((vault) => vault.botIds.includes(botId))) return

  const vaults = stored.vaults.map((vault) => ({
    ...vault,
    botIds: vault.botIds.filter((id) => id !== botId),
  }))

  storage.kv.put(KEY, { ...stored, vaults })
}
