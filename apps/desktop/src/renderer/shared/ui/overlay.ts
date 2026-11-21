// One surface and one motion language for every overlay (docs/interface.md, "Overlays share one
// surface and motion language"). Popover, Select, Tooltip, the menus and the slash menu float;
// Dialog, Command and Sheet are modal. Motion runs on Base UI's `data-starting-style` and
// `data-ending-style` transitions, never keyframes, so an overlay closed mid-open reverses from
// where it is instead of restarting.

/** The floating surface: a solid popover fill, a hairline, the popover shadow and the card radius. */
export const overlaySurfaceClassName =
  "rounded-lg border border-border bg-popover text-popover-foreground shadow-popover"

/** The modal surface: the floating one, lifted to the dialog shadow. */
export const dialogSurfaceClassName =
  "rounded-lg border border-border bg-popover text-popover-foreground shadow-dialog"

/**
 * Floating enter and exit: a fade with a 0.97 scale out of the trigger's transform origin, in at
 * the popover duration and out at the shorter exit one.
 */
export const overlayMotionClassName =
  "origin-(--transform-origin) transition-[scale,opacity] duration-(--motion-popover) ease-out data-starting-style:scale-97 data-starting-style:opacity-0 data-ending-style:scale-97 data-ending-style:opacity-0 data-ending-style:duration-(--motion-exit)"

/** Modal enter and exit: the floating recipe from the centre, at the dialog duration. */
export const dialogMotionClassName =
  "origin-center transition-[scale,opacity] duration-(--motion-dialog) ease-out data-starting-style:scale-97 data-starting-style:opacity-0 data-ending-style:scale-97 data-ending-style:opacity-0 data-ending-style:duration-(--motion-exit)"

/**
 * Keyboard-summoned overlays (⌘K, ⌘J) open in the frame the key lands and leave with a short
 * opacity-only exit: something opened a hundred times a day never makes the reader wait for it.
 */
export const instantMotionClassName =
  "data-starting-style:scale-100 data-starting-style:opacity-100 data-ending-style:scale-100"

/** The one backdrop behind every modal overlay, fading with its dialog. */
export const scrimClassName =
  "fixed inset-0 isolate z-50 bg-scrim transition-opacity duration-(--motion-dialog) ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-(--motion-exit)"

/** The backdrop for a keyboard-summoned overlay: there on open, fading out on close. */
export const instantScrimClassName = "data-starting-style:opacity-100"
