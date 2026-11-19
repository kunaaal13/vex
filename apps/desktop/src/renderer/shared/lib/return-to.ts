/**
 * Where signing in should come back to: this page with its query, so a chat keeps its thread and a
 * bookmark keeps its turn. Sign-in itself returns to the bots, since returning there would loop.
 */
export function returnTo(): string {
  const { pathname, search, hash } = window.location

  return pathname === "/sign-in" ? "/" : `${pathname}${search}${hash}`
}

/** Opens sign-in with a path for the session to return to. */
export function signInRoute(path = returnTo()) {
  return { to: "/sign-in", search: { redirect: path } } as const
}
