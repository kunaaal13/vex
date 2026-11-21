/**
 * The screens `bun run shots` captures, and what each one must measure.
 *
 * One entry per screen: the file name, the path, an optional control to click before the
 * measurement, and `expect`, the numbers the screen has to keep. The capture run fails a screen
 * whose column, gutters, overflow, clipping or contrast miss what its entry declares, so adding a
 * screen means stating what it must hold true rather than only pointing at a path.
 *
 * Numbers are CSS pixels, measured at both viewports (`wide` is 1280x900, `narrow` 420x900). A
 * column is the page's content column; a gutter is the space from the window edge to it, left and
 * right. Change a screen's layout and its entry changes in the same commit.
 */
import type { Viewport } from "./shot"

export interface ShotRoute {
  /** The PNG's name, before the viewport and appearance: `inbox-wide-light.png`. */
  name: string
  /** The page's path, as the router sees it. */
  path: string
  /** A visible control to click before measuring, by its text or accessible name. */
  click?: string
  /** A shortcut to press before the measurement (`"mod+k"`), after any click. */
  press?: string
  /** The viewports this screen exists at, when not both: the sidebar's menus have no phone path. */
  viewports?: readonly Viewport[]
  /**
   * Where the markup comes from, when it is not a page of the app: a response of the server's own
   * pages (`/download`, `/invite/:code`), or the window's can't-load page. Both are rendered from
   * their own source in the revision being captured, so they pair like every other screen.
   */
  source?: "page" | "unreachable"
  /**
   * Captures this screen with a colour scheme already saved in the profile, opposite to the system
   * it opens on, so which scheme outranks which is a picture and a number rather than an
   * assumption. `wins` is a page behind sign-in, where the saved scheme must be the one shown;
   * `ignored` is the way in, which follows the system whatever is saved, so an old scheme cannot
   * decide how the door looks.
   */
  savedTheme?: "wins" | "ignored"
  /**
   * A look (a theme preset's id) saved in the profile for both variants before the capture, so a
   * preset whose colours sit closest to the contrast floor is measured, not only Vex's own.
   */
  savedLook?: string
  /**
   * Holds every answer back and photographs the screen `firstFrame` milliseconds in, so the frame
   * a person sees before the data lands is a picture: `absent` then names text that must not be
   * there yet. This is how a delayed loading state becomes a number instead of a claim.
   */
  firstFrame?: {
    delayMs: number
    at: number
    /** The reads to hold back, which must not be the shell's own. */ hold: string
  }
  /** What this screen must measure, or null for a screen with no column of its own. */
  expect: {
    /** The content column's width and the space either side of it, per viewport; null for a
     * screen photographed before it lays one out, or one that has none. */
    column: Record<
      Viewport,
      { width: number; gutterLeft: number; gutterRight: number } | null
    > | null
    /** The smallest contrast ratio any text on this screen may have, against WCAG AA. */
    contrast: number
    /** Clipped boxes allowed on this screen. */
    clipped: number
    /**
     * The scrolling this screen is allowed: `false` for a sheet that has to fit its window, or the
     * room its content reaches in CSS pixels. A page that grows past its number, or one that
     * starts scrolling when it should not, is a different screen and fails the run.
     */
    scrolls?: false | number
    /**
     * The share of its own colour every text box must paint, from the frame's own pixels. Declared
     * where the screen has an entrance to finish, so a capture caught mid transition fails.
     */
    ink?: number
    /** Text the screen must not show yet, checked on a `firstFrame` capture. */
    absent?: readonly string[]
    /** Text the screen must show by then. The pair of them is what a delayed loading state is. */
    present?: readonly string[]
  }
}

/** A column and its gutters, as measured at each viewport: width, left gutter, right gutter. */
const column = (
  wide: readonly [width: number, left: number, right: number],
  narrow: readonly [width: number, left: number, right: number],
): ShotRoute["expect"]["column"] => ({
  wide: { width: wide[0], gutterLeft: wide[1], gutterRight: wide[2] },
  narrow: { width: narrow[0], gutterLeft: narrow[1], gutterRight: narrow[2] },
})

/** The smallest contrast ratio WCAG AA allows for normal text; declared on every screen. */
const AA = 4.5

const ALL_ROUTES: readonly ShotRoute[] = [
  {
    name: "sign-in",
    path: "/sign-in",
    expect: {
      column: column([384, 448, 448], [372, 24, 24]),
      contrast: AA,
      clipped: 0,
      ink: 0.9,
      scrolls: false,
    },
  },
  {
    name: "sign-in-saved-theme",
    path: "/sign-in",
    savedTheme: "ignored",
    expect: {
      column: column([384, 448, 448], [372, 24, 24]),
      contrast: AA,
      clipped: 0,
      ink: 0.9,
      scrolls: false,
    },
  },

  {
    name: "home",
    path: "/",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  // Menus and overlays, opened the way a person opens them: the account menu lives in the
  // sidebar, which a phone does not show, so it is wide only. They sit away from
  // routines-first-frame: the held routines read it leaves in flight would delay the next load.
  {
    name: "account-menu",
    path: "/inbox",
    click: "Account menu for kartik@vex.local",
    viewports: ["wide"],
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // The inbox behind the menu scrolls as it does on its own.
      scrolls: 87,
    },
  },
  {
    name: "routine-menu",
    path: "/routines",
    click: "Actions for Morning check-in",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "command-palette",
    path: "/",
    press: "mod+k",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // The palette's own list scrolls past its last group.
      scrolls: 62,
    },
  },

  {
    name: "inbox",
    path: "/inbox",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // Every group is a bordered card, so a phone scrolls a little further.
      scrolls: 206,
    },
  },
  {
    name: "bots-gallery",
    path: "/bots/gallery",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "new-bot",
    path: "/bots/new",
    expect: {
      column: column([576, 476, 228], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },

  {
    name: "routines",
    path: "/routines",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  // The loading flash, as a frame: the routines read is held back for 1500ms and the screen is
  // photographed at 150ms, before `Delayed` has had time to say anything. A screen that renders
  // its loading text on the first frame fails this one.
  {
    name: "routines-first-frame",
    path: "/routines",
    firstFrame: { delayMs: 1_500, at: 150, hold: "/api/v1/routines" },
    expect: { column: null, contrast: AA, clipped: 0, absent: ["Loading bots"], scrolls: false },
  },

  {
    name: "chat",
    path: "/bots/1?thread=1",
    expect: {
      column: column([736, 396, 148], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "new-room",
    path: "/rooms/new",
    expect: {
      column: column([576, 476, 228], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "room",
    path: "/rooms/1",
    expect: {
      column: column([736, 396, 148], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },

  {
    name: "project",
    path: "/projects/1",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "project-settings",
    path: "/projects/1",
    click: "Settings",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },

  {
    name: "bot-settings",
    path: "/bots/1/settings",
    expect: {
      column: column([576, 476, 228], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // The 44px section pills and a six-row role field.
      scrolls: 328,
    },
  },
  {
    name: "bot-settings-engine",
    path: "/bots/1/settings/engine",
    expect: {
      column: column([576, 476, 228], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "bot-settings-memory",
    path: "/bots/1/settings/memory",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "bot-settings-routines",
    path: "/bots/1/settings/routines",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "bot-settings-skills",
    path: "/bots/1/settings/skills",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "bot-settings-tools",
    path: "/bots/1/settings/tools",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 692,
    },
  },
  {
    name: "bot-settings-webhooks",
    path: "/bots/1/settings/webhooks",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "bot-settings-template",
    path: "/bots/1/settings/template",
    expect: {
      column: column([576, 476, 228], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 38,
    },
  },

  {
    name: "settings-advanced",
    path: "/settings/advanced",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 223,
    },
  },
  {
    name: "settings-appearance",
    path: "/settings/appearance",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 817,
    },
  },
  {
    name: "settings-appearance-saved-theme",
    path: "/settings/appearance",
    savedTheme: "wins",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 817,
    },
  },
  // Solarized's light paper and muted ink sit closest to the contrast floor of the shipped looks.
  {
    name: "settings-appearance-solarized",
    path: "/settings/appearance",
    savedLook: "solarized",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 817,
    },
  },
  {
    name: "settings-browser",
    path: "/settings/browser",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "settings-models",
    path: "/settings/models",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // Connected over four directory sections, so the narrow viewport is the taller of the two.
      scrolls: 2295,
    },
  },
  {
    name: "settings-mcp",
    path: "/settings/mcp",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: 3587,
    },
  },
  {
    name: "settings-memory",
    path: "/settings/memory",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "settings-notifications",
    path: "/settings/notifications",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // Three sections, so the narrow viewport runs a little past its window.
      scrolls: 51,
    },
  },
  {
    name: "settings-people",
    path: "/settings/people",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // Two sections and a row per person, so the narrow viewport just passes its window.
      scrolls: 48,
    },
  },
  {
    name: "settings-projects",
    path: "/settings/projects",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "settings-runners",
    path: "/settings/runners",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
  {
    name: "settings-skills",
    path: "/settings/skills",
    expect: {
      column: column([768, 380, 132], [420, 0, 0]),
      contrast: AA,
      clipped: 0,
      // Three settings sections and a row per skill, so a phone scrolls a hair.
      scrolls: 10,
    },
  },

  // Not a route of the app: the window's can't-load page, rendered from the revision being
  // captured. The server's /download and /invite pages now redirect, so they have no screen.
  {
    name: "unreachable",
    path: "/unreachable",
    source: "unreachable",
    expect: {
      column: column([232, 524, 524], [232, 94, 94]),
      contrast: AA,
      clipped: 0,
      scrolls: false,
    },
  },
]

/** `SHOTS_ONLY` narrows a run to a comma separated list of screen names. */
const listed = (value: string | undefined) =>
  value
    ?.split(",")
    .map((name) => name.trim())
    .filter(Boolean) ?? []

/**
 * `SHOTS_WITHOUT` names the screens a revision no longer has. The branch that deletes a screen
 * declares the deletion, so the run reports it as a difference instead of failing on a route that
 * is gone on purpose.
 */
export const WITHHELD: readonly string[] = listed(process.env["SHOTS_WITHOUT"])

const only = listed(process.env["SHOTS_ONLY"])

/** Every screen the table knows, whatever this run narrowed itself to. */
export const ALL_SHOT_ROUTES: readonly ShotRoute[] = ALL_ROUTES

export const SHOT_ROUTES: readonly ShotRoute[] = ALL_ROUTES.filter(
  (route) => !WITHHELD.includes(route.name) && (only.length === 0 || only.includes(route.name)),
)
