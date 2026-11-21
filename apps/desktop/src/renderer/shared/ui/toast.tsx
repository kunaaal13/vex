import type { CSSProperties } from "react"
import { Toaster as SonnerToaster, toast } from "sonner"

const toastStyle: CSSProperties & Record<`--${string}`, string> = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
}

const toastOptions = { className: "font-sans" }

/**
 * The duration for a toast that carries an action or the only copy of a failure: it stays until
 * dismissed (WCAG 2.2.1), since a timer can take the one way to act before it is read. Every
 * other toast keeps Sonner's timer, which pauses while hovered.
 */
export const LASTING_TOAST = Number.POSITIVE_INFINITY

/** One app-wide Sonner viewport, styled with the app's light/dark surface tokens. */
export function ToastViewport() {
  return (
    <SonnerToaster
      position="bottom-right"
      closeButton
      style={toastStyle}
      toastOptions={toastOptions}
    />
  )
}

/** Sonner's stable manager for promise transitions and actionable notifications. */
export { toast }
