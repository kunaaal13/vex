/** Where the key used for a Jev call comes from. */
export type TypeSafeKeySource = "byok" | "platform" | "missing"

/** The honest label a preview can report, kept local so engines need not import protocol. */
export type AvatarSourceLike = "byok" | "platform" | "missing-key" | "unavailable" | "no-fit"

/** A usable key and its origin; `key` is null only for the `missing` source. */
export interface ResolvedTypeSafeKey {
  key: string | null
  source: TypeSafeKeySource
}

/** Utilities prefer platform funding; high-volume work must use the user's own quota. */
export function resolveTypeSafeKey(
  byok: string | null | undefined,
  platformKey: string | null | undefined,
  purpose: "utility" | "high-volume" = "utility",
): ResolvedTypeSafeKey {
  const own = byok?.trim()
  const platform = platformKey?.trim()

  if (purpose === "utility" && platform) return { key: platform, source: "platform" }

  if (own) return { key: own, source: "byok" }

  return { key: null, source: "missing" }
}

/** Map key funding and the Jev outcome to an honest avatar source label. */
export function avatarSourceFor(
  resolved: TypeSafeKeySource,
  state: "answered" | "no-fit" | "failed",
): AvatarSourceLike {
  if (state === "failed") return "unavailable"

  if (resolved === "missing") return "missing-key"

  if (state === "no-fit") return "no-fit"

  return resolved
}
