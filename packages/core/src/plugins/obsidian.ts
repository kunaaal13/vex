import { z } from "zod"

import { ProjectPath } from "../projects/schema"

export const ObsidianVaultId = z.int().positive()

export const ObsidianVaultAccess = z.object({
  botIds: z.array(z.int().positive()).max(100),
  writable: z.boolean(),
})

export type ObsidianVaultAccess = z.infer<typeof ObsidianVaultAccess>

export const ConnectObsidianVault = ObsidianVaultAccess.extend({
  name: z.string().trim().min(1).max(60),
  runnerId: z.string().min(1).max(150),
  path: ProjectPath,
})

export type ConnectObsidianVault = z.infer<typeof ConnectObsidianVault>

export const ObsidianVault = ConnectObsidianVault.extend({ id: ObsidianVaultId })
export type ObsidianVault = z.infer<typeof ObsidianVault>

export const VaultFile = z
  .string()
  .min(1)
  .max(500)
  .refine((path) => {
    if (!/\.(md|base|canvas)$/i.test(path) || /[\\:]/.test(path)) return false

    for (let i = 0; i < path.length; i += 1) {
      const code = path.charCodeAt(i)

      if (code < 32 || code === 127) return false
    }

    return path.split("/").every((part) => part.length > 0 && !part.startsWith("."))
  }, "Use a vault-relative .md, .base or .canvas path outside hidden folders.")

const Revision = z.string().regex(/^[a-f0-9]{64}$/)
const Content = z.string().max(48_000)

export const ObsidianAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("inspect") }),
  z.object({ kind: z.literal("search"), query: z.string().trim().max(200) }),
  z.object({ kind: z.literal("read"), path: VaultFile }),
  z.object({ kind: z.literal("create"), path: VaultFile, content: Content }),
  z.object({ kind: z.literal("replace"), path: VaultFile, revision: Revision, content: Content }),
  z.object({ kind: z.literal("move"), path: VaultFile, to: VaultFile, revision: Revision }),
])

export type ObsidianAction = z.infer<typeof ObsidianAction>

export const RunnerObsidianInput = z.object({
  runnerId: z.string().min(1).max(150),
  path: ProjectPath,
  action: ObsidianAction,
})

export type RunnerObsidianInput = z.infer<typeof RunnerObsidianInput>
