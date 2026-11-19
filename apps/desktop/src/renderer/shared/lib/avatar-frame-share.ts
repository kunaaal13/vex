interface Frame {
  members: number
  scratch?: CanvasRenderingContext2D | null
  tick?: number
}

const frames = new Map<string, Frame>()

/** Size a canvas in backing pixels without clearing an unchanged frame. */
export function resizeAvatarCanvas(canvas: HTMLCanvasElement, pixels: number) {
  if (canvas.width === pixels && canvas.height === pixels) return

  canvas.width = pixels
  canvas.height = pixels
}

/** Share the painted pixels while multiple visible canvases need the same animated stock frame. */
export function joinAvatarFrame(key: string) {
  const existing = frames.get(key)
  const frame: Frame = existing ?? { members: 0 }

  if (!existing) frames.set(key, frame)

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

      if (frame.scratch === undefined) {
        frame.scratch = document.createElement("canvas").getContext("2d")
      }

      const scratch = frame.scratch

      if (!scratch) {
        draw(target, pixels)

        return
      }

      if (frame.tick !== tick || scratch.canvas.width !== pixels) {
        resizeAvatarCanvas(scratch.canvas, pixels)
        draw(scratch, pixels)
        frame.tick = tick
      }

      target.save()
      target.resetTransform()
      target.globalAlpha = 1
      // Replace transparent pixels too, so a moving dot cannot leave its previous pixels behind.
      target.globalCompositeOperation = "copy"
      target.drawImage(scratch.canvas, 0, 0)
      target.restore()
    },
    leave() {
      frame.members--

      if (frame.members === 0) frames.delete(key)
    },
  }
}
