/**
 * One screen in one appearance at one viewport, as the capture measured it. Shared by the capture
 * run (which writes it) and the report (which diffs two of them).
 */
import { z } from "zod"

/** The two window widths every screen is captured at: a desktop window, and a phone-sized one. */
export const VIEWPORTS = {
  wide: { width: 1280, height: 900 },
  narrow: { width: 420, height: 900 },
} as const

export type Viewport = keyof typeof VIEWPORTS

/** A box a person can aim at, keyed so the same control matches across two revisions. */
export const Box = z.object({
  key: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

export type Box = z.infer<typeof Box>

/** One text colour pair that misses WCAG AA. */
export const ContrastFailure = z.object({
  text: z.string(),
  ratio: z.number(),
  size: z.number(),
  weight: z.number(),
  color: z.string(),
  background: z.string(),
})

export type ContrastFailure = z.infer<typeof ContrastFailure>

/**
 * The vocabulary a screen shares with every other screen, as numbers: the type it sets, the corner
 * and edge it draws, the space a field leaves under its label, and the ring a focused control
 * shows. Drift is invisible one screen at a time, so these are compared across screens.
 */
export const Styles = z.object({
  /** Every piece of text on the screen: its size, weight and the component it belongs to. */
  type: z.array(
    z.object({
      slot: z.string(),
      area: z.string(),
      tag: z.string(),
      size: z.number(),
      weight: z.number(),
      text: z.string(),
    }),
  ),
  /** Every bordered or rounded box: its corner radius and edge, in CSS pixels. */
  shape: z.array(
    z.object({
      slot: z.string(),
      area: z.string(),
      tag: z.string(),
      label: z.string(),
      radius: z.number(),
      border: z.number(),
      width: z.number(),
      height: z.number(),
    }),
  ),
  /** Label to control: the label's own type and the vertical gap beneath it. */
  fields: z.array(
    z.object({
      label: z.string(),
      slot: z.string(),
      area: z.string(),
      size: z.number(),
      weight: z.number(),
      gap: z.number(),
      controlHeight: z.number(),
      control: z.string(),
    }),
  ),
  /** The ring each focusable control shows while focused, exactly as the engine paints it. */
  focus: z.array(
    z.object({
      slot: z.string(),
      area: z.string(),
      tag: z.string(),
      label: z.string(),
      ring: z.string().nullable(),
      outline: z.string().nullable(),
    }),
  ),
})

export type Styles = z.infer<typeof Styles>

/** What the page says about itself, measured in the page. */
export const Reading = z.object({
  /** What the page asked the system for, from its own media query. */
  system: z.enum(["light", "dark"]),
  /** The page's content column: its box, the width it caps itself at, and the space either side. */
  column: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
      maxWidth: z.number().nullable(),
      gutterLeft: z.number(),
      gutterRight: z.number(),
    })
    .nullable(),
  /** Whether the document scrolls sideways. */
  overflow: z.boolean(),
  /** Elements whose content is cut off inside a hidden or clipped box, either direction. */
  clipped: z.array(z.string()),
  /** The document's height against the window, so a page cut off below the fold is a number. */
  scroll: z
    .object({
      height: z.number(),
      viewport: z.number(),
      room: z.number(),
      sideways: z.boolean(),
      scrolls: z.boolean(),
      container: z.string().nullable(),
    })
    .nullable(),
  /** Every text pair measured, the worst of them, and the ones under WCAG AA. */
  contrast: z.object({
    checked: z.number(),
    failures: z.array(ContrastFailure),
    worst: z.object({ ratio: z.number(), text: z.string() }).nullable(),
  }),
  /** The ink each text box owes, as the luminance its own colour paints against its background. */
  ink: z.array(
    z.object({
      text: z.string(),
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
      ink: z.number(),
      back: z.number(),
    }),
  ),
  /** The boxes of the controls on the screen, for a moved control to be a number. */
  boxes: z.array(Box),
  styles: Styles.nullable(),
  /** The text that painted the least of the ink its own colour promises, and how much of it. */
  /** The page's visible text, to tell a rendered screen from an error page. */
  text: z.string(),
})

export type Reading = z.infer<typeof Reading>

/** One capture, as `<side>.json` holds an array of them. */
export const Shot = z.object({
  route: z.string(),
  name: z.string(),
  viewport: z.enum(["wide", "narrow"]),
  appearance: z.enum(["light", "dark"]),
  file: z.string(),
  /** The appearance the image shows, from its pixels. */
  scheme: z.enum(["light", "dark"]),
  /** The appearance the page asked for. They differ when a screen ignores the system. */
  system: z.enum(["light", "dark"]),
  column: Reading.shape.column,
  overflow: z.boolean(),
  clipped: z.array(z.string()),
  scroll: Reading.shape.scroll,
  contrast: Reading.shape.contrast,
  boxes: z.array(Box),
  styles: Styles.nullable(),
  /** How many finite animations were running at the instant the frame was taken. */
  animations: z.number(),
  /** The text that painted the least ink it owes, when the frame caught it fading in. */
  inkWorst: z.object({ text: z.string(), coverage: z.number() }).nullable(),
  /** The page's visible text, so a screen's copy can be read without opening the PNG. */
  text: z.string(),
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
