import type { BotLook } from "@vex/core/protocol/bot-avatars"
import { useMemo, useRef, type CSSProperties } from "react"

import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useAvatarRenderer } from "@/shared/hooks/use-avatar-renderer"
import { useMediaQuery } from "@/shared/hooks/use-media-query"
import { useTheme } from "@/shared/hooks/use-theme"
import { shownVariant } from "@/shared/lib/theme"

/** A bot's decorative, persistent orb identity. */
export function BotAvatar({
  avatar,
  size = 40,
  className,
}: {
  avatar: BotLook
  size?: number
  className?: string
}) {
  const [advanced] = useAdvancedMode()
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)")
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)")
  const { theme } = useTheme()
  const stock = useRef<HTMLCanvasElement>(null)
  const metal = useRef<HTMLCanvasElement>(null)
  const metalTheme = theme === "system" ? (systemDark ? "dark" : "light") : shownVariant(theme)
  const brightness = metalTheme === "dark" ? 2 : 0.6

  const style = useMemo<CSSProperties>(
    () => ({
      display: "block",
      position: "relative",
      flexShrink: 0,
      width: size,
      height: size,
      filter: `brightness(${brightness})`,
    }),
    [size, brightness],
  )

  useAvatarRenderer(stock, metal, avatar, size, metalTheme, advanced, reduced)

  return (
    <span className={className} aria-hidden="true" style={style}>
      <canvas ref={stock} className="block size-full" />
      <canvas
        ref={metal}
        className="pointer-events-none absolute inset-0 size-full opacity-0 transition-opacity duration-120 motion-reduce:transition-none"
      />
    </span>
  )
}
