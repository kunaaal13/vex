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

interface StorageRead {
  get<T>(key: string): Promise<T | undefined>
}

async function state(storage: StorageRead) {
  return State.parse((await storage.get(KEY)) ?? { nextId: 1, vaults: [] })
}

export async function obsidianVaults(storage: StorageRead): Promise<ObsidianVault[]> {
  return (await state(storage)).vaults
}

export function saveObsidianVault(
  storage: DurableObjectStorage,
  input: ConnectObsidianVault,
  path: ConnectObsidianVault["path"],
): Promise<ObsidianVault> {
  return storage.transaction(async (txn) => {
    const stored = await state(txn)

    if (stored.vaults.length >= MAX_VAULTS) throw new Error("You have reached the vault limit.")

    if (stored.vaults.some((vault) => vault.runnerId === input.runnerId && vault.path === path)) {
      throw new Error("This vault is already connected.")
    }

    const vault = { ...input, path, id: stored.nextId }

    await txn.put(KEY, { nextId: stored.nextId + 1, vaults: [...stored.vaults, vault] })

    return vault
  })
}

export function changeObsidianVault(
  storage: DurableObjectStorage,
  input: z.infer<typeof ChangeObsidianVault>,
): Promise<ObsidianVault> {
  return storage.transaction(async (txn) => {
    const stored = await state(txn)
    const previous = stored.vaults.find((vault) => vault.id === input.id)

    if (!previous) throw new Error("Vault not found.")

    const next = { ...previous, botIds: input.botIds, writable: input.writable }

    await txn.put(KEY, {
      ...stored,
      vaults: stored.vaults.map((vault) => (vault.id === next.id ? next : vault)),
    })

    return next
  })
}

export async function disconnectObsidianVault(
  storage: DurableObjectStorage,
  id: z.infer<typeof ObsidianVaultId>,
): Promise<void> {
  await storage.transaction(async (txn) => {
    const stored = await state(txn)

    await txn.put(KEY, { ...stored, vaults: stored.vaults.filter((vault) => vault.id !== id) })
  })
}
