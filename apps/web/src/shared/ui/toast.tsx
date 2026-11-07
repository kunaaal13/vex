// Synara's notification card (synara apps/web/src/components/ui/notificationSurface.ts, toast.tsx)
// on Base UI Toast, laid out as one compact row: text on the left, the action and dismiss on the
// right, as wide as its content. Neutral copy, the tone carried by the icon; errors add a light
// destructive wash. Base UI owns the list of toasts:
// mount <ToastProvider> and <ToastViewport /> once, then call `useToast().add({ title, … })`;
// `type: "error"` picks the error tone.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Toast as ToastPrimitive } from "@base-ui/react/toast"
import { isDefined } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { XIcon } from "lucide-react"

/** Toast tones: neutral, or an error wash. */
type ToastTone = "default" | "error"

const TONE_CLASS: Record<ToastTone, string> = {
  default: "",
  error:
    "border-destructive/16 bg-[color-mix(in_srgb,var(--destructive)_5%,var(--popover))] [--toast-icon:var(--destructive)] dark:border-destructive/13 dark:bg-[color-mix(in_srgb,var(--destructive)_8%,var(--popover))]",
}

/** Adds, updates and closes toasts from anywhere under <ToastProvider>. */
const useToast = ToastPrimitive.useToastManager

/** Wraps the app once; sets the default duration. */
function ToastProvider({ timeout = 5000, ...props }: ToastPrimitive.Provider.Props) {
  return <ToastPrimitive.Provider timeout={timeout} {...props} />
}

/**
 * Where toasts stack: bottom-right on desktop, full width at the bottom on phones. Renders every
 * toast in the manager with its title, description and optional action.
 */
function ToastViewport({ className, ...props }: ToastPrimitive.Viewport.Props) {
  const { toasts } = ToastPrimitive.useToastManager()

  return (
    <ToastPrimitive.Portal>
      <ToastPrimitive.Viewport
        data-slot="toast-viewport"
        className={cn(
          "fixed inset-x-4 bottom-4 z-[100] m-0 flex flex-col items-stretch gap-2 outline-none sm:inset-x-auto sm:right-4 sm:items-end",
          className,
        )}
        {...props}
      >
        {toasts.map((toast) => {
          const tone: ToastTone = toast.type === "error" ? "error" : "default"

          return (
            <Toast key={toast.id} toast={toast} tone={tone}>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <ToastTitle />
                <ToastDescription />
              </div>
              {isDefined(toast.actionProps) ? <ToastAction /> : null}
              <ToastClose />
            </Toast>
          )
        })}
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Portal>
  )
}

/** One notification. Put a lucide icon first; it takes the tone colour. */
function Toast({
  className,
  tone = "default",
  ...props
}: ToastPrimitive.Root.Props & { tone?: ToastTone }) {
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      data-tone={tone}
      swipeDirection="right"
      className={cn(
        "flex w-full items-center gap-3 rounded-xl border border-border bg-popover/94 py-2 ps-3.5 pe-2 text-md leading-normal sm:w-auto sm:max-w-sm sm:min-w-64 text-popover-foreground shadow-lg/10 backdrop-blur-xl transition-[opacity,translate] duration-200 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0 data-swiping:translate-x-(--toast-swipe-movement-x) data-swiping:duration-0 dark:shadow-lg/15 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-(--toast-icon,currentColor)",
        TONE_CLASS[tone],
        className,
      )}
      {...props}
    />
  )
}

/** The toast's first line. */
function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
  return <ToastPrimitive.Title className={cn("truncate font-medium", className)} {...props} />
}

/** One line of detail, under the title. */
function ToastDescription({ className, ...props }: ToastPrimitive.Description.Props) {
  return (
    <ToastPrimitive.Description
      className={cn("truncate text-sm leading-snug text-muted-foreground empty:hidden", className)}
      {...props}
    />
  )
}

/** The action button (Undo …) from the toast's `actionProps`, right of the text. */
function ToastAction({ className, ...props }: ToastPrimitive.Action.Props) {
  return (
    <ToastPrimitive.Action
      className={cn(
        "h-7 shrink-0 rounded-md border border-border bg-secondary px-2.5 text-sm font-medium text-popover-foreground transition-[background-color,scale] duration-150 ease-out hover:bg-hover-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none enabled:active:scale-[0.96]",
        className,
      )}
      {...props}
    />
  )
}

/** Dismiss button, last in the row. */
function ToastClose({ className, ...props }: ToastPrimitive.Close.Props) {
  return (
    <ToastPrimitive.Close
      aria-label="Dismiss"
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-hover-strong hover:text-popover-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
      {...props}
    >
      <XIcon aria-hidden="true" className="size-3.5" />
    </ToastPrimitive.Close>
  )
}

export {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  type ToastTone,
  ToastViewport,
  useToast,
}
