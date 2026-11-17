import { cn } from "cn"

import { useBackgroundStyle } from "@/shared/hooks/use-background-style"

import { AmbientDots } from "./ambient-dots"

/** Decorative background for Home and empty chats. */
export function AmbientBackground({ dotMask }: { dotMask: string }) {
  const [style] = useBackgroundStyle()

  if (style === "dots") return <AmbientDots className={dotMask} />

  return <DitherBackground className="ambient-dither-scene" />
}

function DitherBackground({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("ambient-dither pointer-events-none absolute inset-0", className)}
    />
  )
}

/** A small, still sample for the appearance setting. */
export function BackgroundPreview({ style }: { style: ReturnType<typeof useBackgroundStyle>[0] }) {
  return (
    <div
      aria-hidden="true"
      className="relative h-22 overflow-hidden rounded-md border border-border bg-app-content"
    >
      {style === "dither" ? (
        <DitherBackground />
      ) : (
        <div className="absolute inset-0 [background-image:radial-gradient(circle,var(--dot-ink)_0.6px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_74%)] bg-size-[7px_7px]" />
      )}
    </div>
  )
}
