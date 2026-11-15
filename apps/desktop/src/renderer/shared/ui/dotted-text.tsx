// Dotted display text, two ways: DottedText sets real text in the Bitcount faces, and DotMatrix
// draws the same words as SVG dots from the glyph table. Neither is body copy.

import { cn } from "cn"
import { useId } from "react"

import { dotArc, type DotKind, dotMatrixGeometry } from "@/shared/lib/dot-matrix"

/**
 * The variable axes the vendored Bitcount cuts actually have, read from their `fvar` tables:
 * `wght` 100–900, `ELSH` 0–100, `ELXP` 0–100, `CRSV` 0–1. There is no `slnt` axis, so nothing here
 * sets one.
 */
export interface DottedVariation {
  /** Weight, 100–900. The default 400 is the cut the lockup uses. */
  wght?: number
  /** Element shift: how far the dots sit off the baseline, 0–100. */
  ELSH?: number
  /** Element expand: dot size, 0–100. `{ ELSH: 8, ELXP: 8 }` is the heavier treatment. */
  ELXP?: number
  /** Cursive, 0–1. Pinned to 0 by default: the lockup is upright, and the font's own default is 0.5. */
  CRSV?: number
}

/** Props for {@link DottedText}. */
export interface DottedTextProps {
  /** `prop` is the proportional face for phrases; `fixed` the monospace one for aligned labels. */
  spacing?: "prop" | "fixed"
  /** Variable-axis settings merged over the defaults. */
  variation?: DottedVariation
  className?: string
  /** Real text: screen readers read it normally, so never pass a picture of words. */
  children: string
}

/**
 * Dotted display text in the lockup's Bitcount style: a display accent for a few words at 11px or
 * more, never body copy, and never the logo (that is `vex-lockup.tsx`).
 *
 * Use `prop` for a short phrase and `fixed` for figures that have to line up in a column.
 */
export function DottedText({ spacing = "prop", variation, className, children }: DottedTextProps) {
  const settings: DottedVariation = { CRSV: 0, ...variation }
  const fontVariationSettings = Object.entries(settings)
    .map(([axis, value]) => `"${axis}" ${value}`)
    .join(", ")

  return (
    <span
      className={className}
      style={{
        fontFamily: `var(--font-dotted${spacing === "fixed" ? "-fixed" : ""})`,
        fontVariationSettings,
      }}
    >
      {children}
    </span>
  )
}

/** Props for {@link DotMatrix}. */
export interface DotMatrixProps {
  /** Text to draw; unknown characters keep their column, so keep it to figures, capitals and `·`. */
  text: string
  /** `figure` takes the silver gradient, `label` the text colour around it. */
  kind?: DotKind
  className?: string
}

/**
 * `text` drawn as round dots on the 5 × 7 cell, one `<path>` per lit dot and nothing for the dark
 * cells. The drawing is decorative, so the text itself is the accessible name.
 */
export function DotMatrix({ text, kind = "figure", className }: DotMatrixProps) {
  const { width, height, dots } = dotMatrixGeometry(text, kind)
  const gradient = `${useId()}-dots`
  const fill = kind === "figure" ? `url(#${gradient})` : "currentColor"

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      aria-label={text}
      className={cn("h-[1em] w-auto shrink-0", className)}
    >
      {/* A `<title>` is how an SVG carries its accessible name; `role="img"` on one is what the
          a11y lint rejects, and the label alone is not reliably exposed. */}
      <title>{text}</title>
      {kind === "figure" ? (
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--dot-top)" />
            <stop offset="1" stopColor="var(--dot-bottom)" />
          </linearGradient>
        </defs>
      ) : null}
      {dots.map((dot) => (
        <path key={`${dot.x}-${dot.y}`} d={dotArc(dot)} fill={fill} />
      ))}
    </svg>
  )
}
