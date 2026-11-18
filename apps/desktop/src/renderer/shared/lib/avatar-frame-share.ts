// One painted orb frame shared by every avatar that draws the same look: a chat's rows all show the
// same bot at the same size, so they animate in step and can copy one paint per tick instead of
// each running the orb's own frame work.

/** One look's frame: drawn once per tick into `scratch`, then copied into each joined canvas. */
export interface AvatarFrameShare {
  readonly key: string
  readonly scratch: HTMLCanvasElement
  readonly targets: Set<HTMLCanvasElement>
  readonly pixels: number
  readonly draw: (ctx: CanvasRenderingContext2D, now: number) => void
  /** The tick the frame was last painted for, so one tick paints once however many avatars ask. */
  painted: number | null
}

const frames = new Map<string, AvatarFrameShare>()

/**
 * Joins `target` to the frame equal avatars draw: the first avatar of a look supplies `draw`, and
 * every later one reuses it. `scratch` comes from `createCanvas` so this stays free of the DOM.
 */
export function joinAvatarFrame(
  key: string,
  target: HTMLCanvasElement,
  pixels: number,
  draw: (ctx: CanvasRenderingContext2D, now: number) => void,
  createCanvas: () => HTMLCanvasElement,
): AvatarFrameShare {
  const existing = frames.get(key)
  const frame: AvatarFrameShare = existing ?? {
    key,
    scratch: createCanvas(),
    targets: new Set(),
    pixels,
    draw,
    painted: null,
  }

  frame.targets.add(target)

  if (!existing) frames.set(key, frame)

  return frame
}

/** Leaves the frame with the canvas it drew into; the last one out removes the frame. */
export function leaveAvatarFrame(frame: AvatarFrameShare, target: HTMLCanvasElement): void {
  frame.targets.delete(target)

  if (frame.targets.size === 0) frames.delete(frame.key)
}

/** Gives a canvas the frame's pixel size, clearing it when the size changes. */
function sizeCanvas(canvas: HTMLCanvasElement, pixels: number): void {
  if (canvas.width === pixels && canvas.height === pixels) return

  canvas.width = pixels
  canvas.height = pixels
}

/**
 * Paints `frame` for `now` and copies it into every canvas it feeds. A second call for the same
 * tick returns at once: avatars sharing a look ask on the same frame, and one paint serves them all.
 */
export function paintAvatarFrame(frame: AvatarFrameShare, now: number): void {
  if (frame.painted === now) return

  frame.painted = now

  const scratch = frame.scratch.getContext("2d")

  // A runtime without 2D canvases has nothing to copy from, so each canvas draws for itself.
  if (!scratch) {
    for (const target of frame.targets) {
      const ctx = target.getContext("2d")

      if (!ctx) continue

      sizeCanvas(target, frame.pixels)
      frame.draw(ctx, now)
    }

    return
  }

  sizeCanvas(frame.scratch, frame.pixels)
  frame.draw(scratch, now)

  for (const target of frame.targets) {
    const ctx = target.getContext("2d")

    if (!ctx) continue

    sizeCanvas(target, frame.pixels)
    ctx.drawImage(frame.scratch, 0, 0)
  }
}
