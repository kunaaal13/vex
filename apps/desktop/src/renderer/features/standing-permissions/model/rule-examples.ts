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

/**
 * One rule can name several targets, and every one of them is compiled. The panel says so with a
 * sentence the gate binds to all three addresses, so nobody splits a three-person rule by guessing.
 */
export const RULE_MULTI_TARGET_EXAMPLE =
  "Never send email to alice@example.com, bob@example.com or carol@example.com"
