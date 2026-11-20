import type { PosthogEnv } from "@vex/server/analytics/posthog"
import type { AccountUsageEnv } from "@vex/server/database/account-usage-routing"
import type { WebPushEnv } from "@vex/server/notify/web-push"
import type { UsageArchiveEnv } from "@vex/server/usage/monthly-archive"
import type { PlatformWebUsageEnv } from "@vex/server/usage/platform-web"

declare global {
  /**
   * The bindings code declares without `wrangler types` knowing about them. The generated `Env` in
   * `worker-configuration.d.ts` carries everything `wrangler.jsonc` names; these are read by the
   * modules that use them, and they are declared in one place so the Worker and every Durable
   * Object it exports see the same environment.
   */
  interface Env
    extends
      PosthogEnv,
      Omit<WebPushEnv, "VEX_ORIGIN">,
      PlatformWebUsageEnv,
      UsageArchiveEnv,
      AccountUsageEnv {
    TINYFISH_API_KEY?: string
    EXA_API_KEY?: string
    /** Vex's dedicated InstaBox workspace key. */
    INSTABOX_API_KEY?: string
    /** Enables provisioning after the hosted-compute rollout is approved. */
    VEX_MANAGED_COMPUTERS_ENABLED?: string
    /** Optional HTTP endpoint serving `ProCreations/auto-200m-2` (`POST { inputs }`). */
    AUTO_GUARD_URL?: string
    /** Optional bearer token sent when calling `AUTO_GUARD_URL`. */
    AUTO_GUARD_TOKEN?: string
    /**
     * PlanetScale's branch for the turn ledger, as `postgresql://role:password@host:5432/db`.
     * Unset leaves the ledger off: no turn is recorded and the activity report says so. See
     * [data](../docs/data.md).
     */
    ANALYTICS_DATABASE_URL?: string
  }
}
