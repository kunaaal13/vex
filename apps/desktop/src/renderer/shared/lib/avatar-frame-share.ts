interface Frame {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  members: number
  /** The backing size painted last; it only ever grows, so a frame is never redrawn smaller. */
  pixels: number
  tick: number
}

const frames = new Map<string, Frame>()

/** Enough identities for a roster or team page without pinning every avatar ever seen. */
const SHARED_LIMIT = 24

/** Size a canvas in backing pixels without clearing an unchanged frame. */
export function resizeAvatarCanvas(canvas: HTMLCanvasElement, pixels: number) {
  if (canvas.width === pixels && canvas.height === pixels) return

  canvas.width = pixels
  canvas.height = pixels
}

/**
 * Paint one frame per identity per rendered frame, at the largest size the identity is shown at.
 *
 * Every copy of an identity shares these pixels: a transcript of one bot's replies would otherwise
 * paint the same dot field once per visible avatar, once per size, sixty times a second. Draws at
 * different display sizes read the shared frame rather than painting their own, so the frame grows
 * to the largest canvas that asks for it and smaller ones scale it down.
 */
function paintOnce(
  frame: Frame,
  pixels: number,
  tick: number,
  draw: (context: CanvasRenderingContext2D, pixels: number) => void,
) {
  if (frame.pixels < pixels) {
    frame.pixels = pixels
    resizeAvatarCanvas(frame.canvas, pixels)
    frame.tick = Number.NaN
  }

  if (frame.tick === tick) return

  draw(frame.context, frame.pixels)
  frame.tick = tick
}

function entryFor(key: string) {
  const existing = frames.get(key)

  if (existing) return existing

  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")

  if (!context) return null

  const frame: Frame = { canvas, context, members: 0, pixels: 0, tick: Number.NaN }

  frames.set(key, frame)

  while (frames.size > SHARED_LIMIT) {
    const oldest = frames.keys().next().value

    if (oldest === undefined) break

    frames.delete(oldest)
  }

  return frame
}

/** Share the painted pixels while several visible canvases need the same animated frame. */
export function joinAvatarFrame(key: string) {
  const frame = entryFor(key)

  if (!frame) {
    return {
      paint: (
        canvas: HTMLCanvasElement,
        target: CanvasRenderingContext2D,
        pixels: number,
        _tick: number,
        draw: (context: CanvasRenderingContext2D, pixels: number) => void,
      ) => {
        resizeAvatarCanvas(canvas, pixels)
        draw(target, pixels)
      },
      leave: () => undefined,
    }
  }

  frame.members++

  return {
    paint(
      canvas: HTMLCanvasElement,
      target: CanvasRenderingContext2D,
      pixels: number,
      tick: number,
      draw: (context: CanvasRenderingContext2D, pixels: number) => void,
    ) {
      resizeAvatarCanvas(canvas, pixels)

      if (frame.members === 1) {
        draw(target, pixels)

        return
      }

      paintOnce(frame, pixels, tick, draw)

      target.save()
      target.resetTransform()
      target.globalAlpha = 1
      // Replace transparent pixels too, so a moving dot cannot leave its previous pixels behind.
      target.globalCompositeOperation = "copy"
      target.drawImage(frame.canvas, 0, 0, pixels, pixels)
      target.restore()
    },
    leave() {
      frame.members--

      if (frame.members === 0 && frames.get(key) === frame) frames.delete(key)
    },
  }
}

/** The frame a masked material samples: one paint per identity per rendered frame. */
export function paintSharedAvatar(
  key: string,
  pixels: number,
  tick: number,
  draw: (context: CanvasRenderingContext2D, pixels: number) => void,
) {
  const frame = entryFor(key)

  if (!frame) return null

  paintOnce(frame, pixels, tick, draw)

  return frame.canvas
}
