import type { PermissionEffect } from "@vex/core/protocol/permissions"

/**
 * The sentence the panel shows under the rule field, one per effect. Each is a rule the gate binds
 * for that effect: an Always rule has to name an action, and the panel must not teach a phrasing
 * `bindStandingRule` refuses.
 */
export const RULE_EXAMPLES: Record<PermissionEffect, string> = {
  allow: "Always allow saving skills",
  deny: "Never delete files",
}
