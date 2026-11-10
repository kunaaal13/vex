import type { CSSProperties } from "react"
import { Toaster as SonnerToaster, toast } from "sonner"

const toastStyle: CSSProperties & Record<`--${string}`, string> = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
}

const toastOptions = { className: "font-sans" }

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
