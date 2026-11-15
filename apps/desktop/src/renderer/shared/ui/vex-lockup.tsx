// Vex's identity: the `[·]` mark and, beside it, the `vex` wordmark. Both are drawn from the
// reference SVG's own numbers — the mark as 14 rounded cells on a 5 × 5 grid, the wordmark as
// outline path data — so the header shows the real logo rather than a lookalike.
//
// This is the only place the geometry lives. The sidebar header, the sign-in gate and anything else
// that needs the identity reads from here.

import { cn } from "cn"

import { VEX_WORDMARK_PATH } from "@/shared/lib/vex-wordmark"

/**
 * The mark's lit cells, as `[x, y]` in the lockup's 500-unit space: both side columns full, and the
 * two inner cells above and below the centre dot. The gaps at top and bottom centre are deliberate.
 */
const MARK_CELLS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 104.17],
  [0, 208.33],
  [0, 312.5],
  [0, 416.67],
  [104.17, 0],
  [104.17, 416.67],
  [312.5, 0],
  [312.5, 416.67],
  [416.67, 0],
  [416.67, 104.17],
  [416.67, 208.33],
  [416.67, 312.5],
  [416.67, 416.67],
]

/** One cell: 83.33 square with the reference's 17.36 corners. */
const CELL = 83.33
const CELL_RADIUS = 17.36

/** The centre dot: same size as a cell, round. */
const DOT_RADIUS = 41.67

/**
 * The `[·]` mark alone, for the collapsed rail and the favicon-sized slots.
 *
 * Decorative by default: it always sits inside something that carries the accessible name (the home
 * link, the app title), so announcing "graphic" beside that name would only add noise. Pass
 * `aria-label` and it becomes a labelled image instead.
 */
export function VexMark({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 500 500"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={props["aria-label"] ? undefined : true}
      className={cn("shrink-0", className)}
      {...props}
    >
      {MARK_CELLS.map(([x, y]) => (
        <rect key={`${x}:${y}`} x={x} y={y} width={CELL} height={CELL} rx={CELL_RADIUS} />
      ))}
      <circle cx={250} cy={250} r={DOT_RADIUS} />
    </svg>
  )
}

/**
 * The full lockup: the mark and the `vex` wordmark in the reference's 2400 × 500 frame, so the
 * spacing between them is the logo's own and never a gap someone guessed.
 *
 * `currentColor` throughout, so it takes the colour of whatever it sits in. Decorative by default,
 * for the same reason as {@link VexMark}.
 */
export function VexLockup({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 2400 500"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={props["aria-label"] ? undefined : true}
      className={cn("shrink-0", className)}
      {...props}
    >
      {MARK_CELLS.map(([x, y]) => (
        <rect key={`${x}:${y}`} x={x} y={y} width={CELL} height={CELL} rx={CELL_RADIUS} />
      ))}
      <circle cx={250} cy={250} r={DOT_RADIUS} />
      <path d={VEX_WORDMARK_PATH} />
    </svg>
  )
}
