// Synara's notification card (synara apps/web/src/components/ui/notificationSurface.ts, toast.tsx)
// on Base UI Toast: rounded-xl popover card at 94% over a backdrop blur, neutral copy, the tone
// carried by the icon; errors add a light destructive wash. Base UI owns the list of toasts:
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
          "fixed inset-x-4 bottom-4 z-[100] m-0 flex flex-col gap-2 outline-none sm:inset-x-auto sm:right-4 sm:w-[min(calc(100vw-2rem),28rem)]",
          className,
        )}
        {...props}
      >
        {toasts.map((toast) => {
          const tone: ToastTone = toast.type === "error" ? "error" : "default"

          return (
            <Toast key={toast.id} toast={toast} tone={tone}>
              <div className="grid gap-0.5">
                <ToastTitle />
                <ToastDescription />
                {isDefined(toast.actionProps) ? <ToastAction /> : null}
              </div>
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
        "relative flex w-full items-start gap-2 rounded-xl border border-border bg-popover/94 px-3.5 py-3 pe-10 text-md leading-normal text-popover-foreground shadow-lg/10 backdrop-blur-xl transition-[opacity,translate] duration-200 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0 data-swiping:translate-x-(--toast-swipe-movement-x) data-swiping:duration-0 dark:shadow-lg/15 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-(--toast-icon,currentColor)",
        TONE_CLASS[tone],
        className,
      )}
      {...props}
    />
  )
}

/** The toast's first line. */
function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
  return <ToastPrimitive.Title className={cn("font-medium", className)} {...props} />
}

/** Up to two lines of detail. */
function ToastDescription({ className, ...props }: ToastPrimitive.Description.Props) {
  return (
    <ToastPrimitive.Description
      className={cn("line-clamp-2 leading-snug text-popover-foreground/72", className)}
      {...props}
    />
  )
}

/** Inline action such as Undo, from the toast's `actionProps`. */
function ToastAction({ className, ...props }: ToastPrimitive.Action.Props) {
  return (
    <ToastPrimitive.Action
      className={cn(
        "-ms-2 mt-1.5 self-start rounded-md px-2 py-0.5 font-medium text-popover-foreground/80 transition-colors hover:bg-popover-foreground/10 hover:text-popover-foreground focus-visible:ring-2 focus-visible:ring-popover-foreground/35 focus-visible:outline-none",
        className,
      )}
      {...props}
    />
  )
}

/** Dismiss button in the top-right corner. */
function ToastClose({ className, ...props }: ToastPrimitive.Close.Props) {
  return (
    <ToastPrimitive.Close
      aria-label="Dismiss"
      className={cn(
        "absolute end-2 top-2 rounded-md p-1 text-popover-foreground/76 transition-colors hover:bg-popover-foreground/10 hover:text-popover-foreground focus-visible:ring-2 focus-visible:ring-popover-foreground/35 focus-visible:outline-none",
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
