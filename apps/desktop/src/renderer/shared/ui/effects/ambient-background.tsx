import { cn } from "cn"
import { useState } from "react"

import { type BackgroundStyle, useBackgroundStyle } from "@/shared/hooks/use-background-style"

import { AmbientDots } from "./ambient-dots"

/**
 * Where the dot field shows: brightest around the middle of the surface, gone before its edges. One
 * shape for every surface that carries the texture, so Home, an empty chat and sign-in match.
 */
const DOT_MASK = "[mask-image:radial-gradient(ellipse_75%_65%_at_50%_44%,#000_28%,transparent_78%)]"

/**
 * The ambient texture behind open, empty surfaces (Home, an empty chat, sign-in, an all-clear
 * inbox): none, the dot matrix field, or the dithered artwork, as chosen in Appearance. It draws in
 * the theme's own ink at a tokenised strength, so a preset tints its own background. Place it in a
 * `relative` box outside any scroller, so it stays behind the window rather than scrolling away.
 */
export function AmbientBackground() {
  const [style] = useBackgroundStyle()

  return <AmbientTexture style={style} />
}

/** The texture alone, at the size of the surface it draws on. */
export function AmbientTexture({
  style,
  className,
}: {
  style: BackgroundStyle
  className?: string
}) {
  const [hasShownDots, setHasShownDots] = useState(style === "dots")

  if (style === "dots" && !hasShownDots) setHasShownDots(true)

  return (
    <>
      {hasShownDots ? (
        <AmbientDots enabled={style === "dots"} className={cn(DOT_MASK, className)} />
      ) : null}
      {style === "dither" ? (
        <div
          aria-hidden="true"
          className={cn("ambient-texture pointer-events-none absolute inset-0", className)}
        />
      ) : null}
    </>
  )
}

/**
 * A still sample of a texture for a preview: CSS only, so a grid of previews runs no canvas and no
 * animation loop. It matches the live texture's grain and ink, cropped to the preview's size.
 */
export function TextureSample({
  style,
  className,
}: {
  style: BackgroundStyle
  className?: string
}) {
  if (style === "plain") return null

  if (style === "dither")
    return (
      <div
        aria-hidden="true"
        className={cn("ambient-texture ambient-texture-sample absolute inset-0", className)}
      />
    )

  return (
    <div aria-hidden="true" className={cn("ambient-dot-preview absolute inset-0", className)} />
  )
}
