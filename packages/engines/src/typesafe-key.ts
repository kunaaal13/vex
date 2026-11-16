/** Where the key used for a one-off Jev call comes from. */
export type TypeSafeKeySource = "byok" | "platform" | "missing"

/** The honest label a preview can report, kept local so engines need not import protocol. */
export type AvatarSourceLike = "byok" | "platform" | "missing-key" | "unavailable" | "no-fit"

/** A usable key and its origin; `key` is null only for the `missing` source. */
export interface ResolvedTypeSafeKey {
  key: string | null
  source: TypeSafeKeySource
}

/** The trimmed value, or null when null, undefined or blank. */
function usable(value: string | null | undefined): string | null {
  if (value == null) return null

  const trimmed = value.trim()

  return trimmed ? trimmed : null
}

/**
 * Which TypeSafe key pays for a one-off Jev call. `prefer` chooses which usable key wins when
 * both exist: `"byok"` (default, keeps existing callers) or `"platform"` (funds cheap one-offs
 * like avatar picks). If the preferred key is missing, the other one is used; if neither is
 * usable, none (Jev is skipped). Pure: no I/O, env or logging.
 */
export function resolveTypeSafeKey(
  byok: string | null | undefined,
  platformKey: string | undefined,
  prefer: "byok" | "platform" = "byok",
): ResolvedTypeSafeKey {
  const own = usable(byok)
  const platform = usable(platformKey)

  if (prefer === "platform") {
    if (platform) return { key: platform, source: "platform" }

    if (own) return { key: own, source: "byok" }

    return { key: null, source: "missing" }
  }

  if (own) return { key: own, source: "byok" }

  if (platform) return { key: platform, source: "platform" }

  return { key: null, source: "missing" }
}

/** Whether another Jev call fits in the budget. A negative count is treated as zero. */
export function budgetPermits(count: number, limit: number): boolean {
  return Math.max(0, count) < limit
}

/** Decide whether a preview may call Jev, and the honest state to report when it cannot. */
export function previewGate(
  byokUnreadable: boolean,
  resolved: TypeSafeKeySource,
  budgetAllowed: boolean,
): { callJev: boolean; state: "answered" | "failed" } {
  if (byokUnreadable) return { callJev: false, state: "failed" }

  if (resolved === "platform" && !budgetAllowed) return { callJev: false, state: "failed" }

  return { callJev: true, state: "answered" }
}

/**
 * Map a resolved key source and a Jev call outcome to an honest avatar source label.
 * Pure: no I/O, env or logging. `missing` means no key was ever available, so it wins first.
 */
export function avatarSourceFor(
  resolved: TypeSafeKeySource,
  state: "answered" | "no-fit" | "failed",
): AvatarSourceLike {
  if (state === "failed") return "unavailable"

  if (resolved === "missing") return "missing-key"

  if (state === "no-fit") return "no-fit"

  return resolved
}
