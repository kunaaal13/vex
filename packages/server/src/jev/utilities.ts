import {
  pickOrb,
  type AvatarSource,
  type BotLook,
  type OrbLook,
  type OrbFamily,
  type OrbFinish,
  type OrbTint,
  type OrbVariant,
} from "@vex/core/bots/avatars"
import type { PreviewBotAvatarInput } from "@vex/core/bots/schema"
import type { GreetingContext } from "@vex/core/jev/greeting-schema"
import { avatarSourceFor, resolveTypeSafeKey, type TypeSafeKeySource } from "@vex/core/jev/key"
import { isNumber, isObject, isString } from "@vex/core/utils/guards"

interface OrbPreference {
  family: OrbFamily
  finish: OrbFinish
  variant: OrbVariant
  tint: OrbTint
}

/** Account-scoped effects for Jev utilities; the caller retains credentials, budgets and roster ownership. */
export interface JevUtilityPorts {
  platformKey: string | null
  greetingEnabled: boolean
  openUserKey(): Promise<string | null>
  claimAllowance(utility: "avatar" | "greeting"): Promise<boolean>
  classifyGreeting(key: string, text: string, log: (line: string) => void): Promise<GreetingContext>
  chooseOrb(
    key: string,
    name: string,
    role: string,
    log: (line: string) => void,
    budgetMs: number,
  ): Promise<OrbPreference | null>
  usedAvatars(): readonly BotLook[]
  log(line: string): void
}

/** A short, key-free diagnostic: code, status and validation paths, never the error message. */
function jevFailure(cause: unknown): string {
  const parts: string[] = [
    `code=${isObject(cause) && isString(cause.code) ? cause.code : "unknown"}`,
  ]

  if (isObject(cause) && isNumber(cause.status)) parts.push(`status=${cause.status}`)

  if (isObject(cause) && cause.code === "validation" && isString(cause.detail)) {
    const paths = /invalid answers at \[([^\]]*)\]/.exec(cause.detail)?.[1]

    if (paths) parts.push(`paths=${paths}`)
  }

  return parts.join(" ")
}

/** Funded, budgeted Jev utilities with stable fallbacks and key-free diagnostics. */
export class JevUtilities {
  constructor(private readonly ports: JevUtilityPorts) {}

  private readonly log = (line: string): void => this.ports.log(`[jev] ${line}`)

  private async funding() {
    // Platform funding must not open the user's sealed credentials.
    if (this.ports.platformKey?.trim()) return resolveTypeSafeKey(null, this.ports.platformKey)

    return resolveTypeSafeKey(await this.ports.openUserKey(), null)
  }

  /** Classify a home request only when enabled and admitted; unavailable work stays absent. */
  async classifyGreeting(text: string): Promise<GreetingContext | null> {
    if (!this.ports.greetingEnabled) return null

    try {
      const { key } = await this.funding()

      if (!key) return null

      const admitted = await this.ports.claimAllowance("greeting")

      if (!admitted) return null

      return await this.ports.classifyGreeting(key, text, this.log)
    } catch (cause) {
      this.log(`greeting context unavailable ${jevFailure(cause)}`)

      return null
    }
  }

  /** Preview a bot's orb without reserving it; roster occupancy is read after the model finishes. */
  async previewAvatar(
    input: PreviewBotAvatarInput,
  ): Promise<{ avatar: OrbLook; source: AvatarSource }> {
    const { name, role, budgetMs } = input

    if (!name && !role) throw new Error("Enter a name or description")

    let resolved: TypeSafeKeySource = "missing"
    let choice: OrbPreference | null = null
    let state: "answered" | "no-fit" | "failed" = "answered"

    try {
      const funding = await this.funding()

      resolved = funding.source

      if (funding.key) {
        const admitted = await this.ports.claimAllowance("avatar")

        if (admitted) {
          choice = await this.ports.chooseOrb(
            funding.key,
            name,
            role,
            this.log,
            Math.min(budgetMs ?? 8000, 8000),
          )

          if (choice === null) state = "no-fit"
        } else {
          state = "failed"
          this.log("avatar burst allowance exhausted")
        }
      }
    } catch (cause) {
      state = "failed"
      this.log(`orb selection failed ${jevFailure(cause)}; using a stable fallback`)
    }

    const source: AvatarSource = avatarSourceFor(resolved, state)
    const taken = this.ports.usedAvatars()

    return {
      avatar: pickOrb(
        name,
        role,
        taken,
        choice?.family,
        choice?.finish,
        choice?.variant,
        choice?.tint,
      ),
      source,
    }
  }
}
