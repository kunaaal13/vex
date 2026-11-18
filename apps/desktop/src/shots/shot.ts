/**
 * One screen in one appearance, as the capture measured it. Shared by the capture run (which
 * writes it) and the report (which diffs two of them).
 */
import { z } from "zod"

/** What the page says about itself, measured in the page. */
export const Reading = z.object({
  /** What the page asked the system for, from its own media query. */
  system: z.enum(["light", "dark"]),
  /** The page's content column: its box and the width it caps itself at, when it renders one. */
  column: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
      maxWidth: z.number().nullable(),
    })
    .nullable(),
  /** Whether the document scrolls sideways. */
  overflow: z.boolean(),
  /** Elements whose content is cut off inside a hidden or clipped box. */
  clipped: z.array(z.string()),
  /** Whether the router's error or not-found page rendered. */
  error: z.boolean(),
  /** The page's visible text, for the log line that says which screen this was. */
  text: z.string(),
})

export type Reading = z.infer<typeof Reading>

/** One capture, as `<side>.json` holds an array of them. */
export const Shot = z.object({
  route: z.string(),
  name: z.string(),
  appearance: z.enum(["light", "dark"]),
  file: z.string().regex(/^[a-zA-Z0-9-]+\.png$/),
  /** The appearance the image shows, from its pixels. */
  scheme: z.enum(["light", "dark"]),
  /** The appearance the page asked for. They differ when a screen ignores the system. */
  system: z.enum(["light", "dark"]),
  column: Reading.shape.column,
  overflow: z.boolean(),
  clipped: z.array(z.string()),
  /** Console errors and load failures, with duplicates removed. */
  errors: z.array(z.string()),
  /**
   * How much of this screen's own image changes between two captures of the same revision: the
   * floor any before and after difference has to beat, since animated screens never match twice.
   */
  noise: z.number(),
  /** Why this capture fails the run, empty when it passes. */
  failures: z.array(z.string()),
})

export type Shot = z.infer<typeof Shot>
