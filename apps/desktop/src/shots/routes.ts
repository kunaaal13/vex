/**
 * The screens `bun run shots` captures. One line per screen: the file name, and the path the
 * app's router is pointed at. Every route is rendered in light and dark at the same viewport, so
 * adding a screen is one line here.
 *
 * The list is the surfaces a person opens: the two signed-out pages, the shell's pages, and the
 * settings a change is usually checked against. Keep it to screens that render without a bot
 * thread, since a thread needs a live turn.
 */
export interface ShotRoute {
  /** The PNG's name, before the appearance: `inbox-light.png`. */
  name: string
  /** The page's path, as the router sees it. */
  path: string
}

export const SHOT_ROUTES: readonly ShotRoute[] = [
  { name: "sign-in", path: "/sign-in" },
  { name: "sign-up", path: "/sign-up" },
  { name: "home", path: "/" },
  { name: "inbox", path: "/inbox" },
  { name: "bots-gallery", path: "/bots/gallery" },
  { name: "new-bot", path: "/bots/new" },
  { name: "routines", path: "/routines" },
  { name: "settings-appearance", path: "/settings/appearance" },
  { name: "settings-engines", path: "/settings/engines" },
  { name: "settings-people", path: "/settings/people" },
]
