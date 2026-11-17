/** Account roles shared by admission policy and persisted membership. */
export const ROLES = ["owner", "admin", "member"] as const

/** One account's membership role. */
export type Role = (typeof ROLES)[number]
