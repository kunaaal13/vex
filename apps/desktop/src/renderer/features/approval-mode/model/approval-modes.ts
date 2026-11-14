import type { ApprovalMode } from "@kriyabot/protocol/bot-socket"

import { type IconComponent, PencilLine, ShieldAlert, ShieldQuestion } from "@/shared/ui/icons"

/** How the picker shows one mode. */
export interface ApprovalModeLook {
  label: string
  /** One line in the menu: what the bot may do without asking. */
  hint: string
  icon: IconComponent
}

/** The modes in the order Shift+Tab steps through them. */
export const APPROVAL_MODES = ["ask", "edits", "full"] as const satisfies readonly ApprovalMode[]

/** Label, menu hint and icon for each mode. */
export const APPROVAL_MODE_LOOKS = {
  ask: {
    label: "Ask first",
    hint: "Asks before anything your rules don't allow.",
    icon: ShieldQuestion,
  },
  edits: {
    label: "Accept edits",
    hint: "Changes files in its folder without asking; asks for the rest.",
    icon: PencilLine,
  },
  full: {
    label: "Don't ask",
    hint: "Does everything without asking, except what your rules block.",
    icon: ShieldAlert,
  },
} satisfies Record<ApprovalMode, ApprovalModeLook>

/** The mode after `mode`, wrapping round: Shift+Tab in the composer. */
export function nextApprovalMode(mode: ApprovalMode): ApprovalMode {
  const index = APPROVAL_MODES.indexOf(mode)

  return APPROVAL_MODES[(index + 1) % APPROVAL_MODES.length] ?? "ask"
}
