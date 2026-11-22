import { cn } from "cn"
import { useState } from "react"

import { type BackgroundStyle, useBackgroundStyle } from "@/shared/hooks/use-background-style"

import { AmbientDots } from "./ambient-dots"

/**
 * The ambient texture behind Home and empty chats: none, the dot matrix field, dithered artwork
 * or a static grain. It draws in the theme's own ink at a tokenised strength, so a preset tints its own
 * background and the layer fades out before it reaches anything anyone has to read.
 */
export function AmbientBackground({ dotMask }: { dotMask: string }) {
  const [style] = useBackgroundStyle()

  return <AmbientTexture style={style} dotMask={dotMask} />
}

/** The texture alone, at the size of the surface it draws on. */
export function AmbientTexture({
  style,
  dotMask,
  className,
}: {
  style: BackgroundStyle
  dotMask?: string
  className?: string
}) {
  const [hasShownDots, setHasShownDots] = useState(style === "dots")

  if (style === "dots" && !hasShownDots) setHasShownDots(true)

  return (
    <>
      {hasShownDots ? (
        <AmbientDots enabled={style === "dots"} className={cn(dotMask, className)} />
      ) : null}
      {style === "dither" || style === "grain" ? (
        <div
          aria-hidden="true"
          className={cn(
            "ambient-texture pointer-events-none absolute inset-0",
            style === "grain" && "ambient-grain",
            className,
          )}
        />
      ) : null}
    </>
  )
}

/**
 * A still sample of a texture for a preview: CSS only, so a grid of previews runs no canvas and no
 * animation loop.
 */
export function TextureSample({
  style,
  className,
}: {
  style: BackgroundStyle
  className?: string
}) {
  if (style === "plain") return null

  if (style === "dither" || style === "grain")
    return (
      <div
        aria-hidden="true"
        className={cn(
          "ambient-texture absolute inset-0",
          style === "grain" && "ambient-grain",
          className,
        )}
      />
    )

  return (
    <div aria-hidden="true" className={cn("ambient-dot-preview absolute inset-0", className)} />
  )
}
