declare global {
  namespace Cloudflare {
    interface Env {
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

  /** The bindings code declares without `wrangler types` knowing about them (see above). */
  interface Env {
    AUTO_GUARD_URL?: string
    AUTO_GUARD_TOKEN?: string
  }
}

export {}
