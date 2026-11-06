export interface Identity {
  id: string
  email: string
}

/**
 * The signed-in user behind a request, or null.
 * Phase 1 step 4 backs this with the Better Auth session; until then every request is anonymous.
 */
export function identify(_request: Request): Promise<Identity | null> {
  return Promise.resolve(null)
}
