declare global {
  namespace Cloudflare {
    interface Env {
      /** Optional HTTP endpoint serving `ProCreations/auto-200m-2` (`POST { inputs }`). */
      AUTO_GUARD_URL?: string
      /** Optional bearer token sent when calling `AUTO_GUARD_URL`. */
      AUTO_GUARD_TOKEN?: string
    }
  }
}

export {}
