/**
 * Where signing in should come back to: this page with its query, so a chat keeps its thread and a
 * bookmark keeps its turn. Sign-in itself returns to the bots, since returning there would loop.
 */
export function returnTo(): string {
  const { pathname, search } = window.location

  return pathname === "/sign-in" ? "/" : `${pathname}${search}`
}
