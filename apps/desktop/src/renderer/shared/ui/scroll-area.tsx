// Scroll area on Base UI ScrollArea with an optional fade at the content edges.

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area"
import { cn } from "cn"

/** Scroll container. `fade` masks the edges that have more content. */
function ScrollArea({
  className,
  children,
  fade = false,
  ...props
}: ScrollAreaPrimitive.Root.Props & { fade?: boolean }) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative size-full min-h-0 overflow-hidden", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className={cn(
          "size-full overscroll-contain rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          fade
            ? "mask-t-from-[calc(100%-min(var(--scroll-edge-fade-size),var(--scroll-area-overflow-y-start)))] mask-b-from-[calc(100%-min(var(--scroll-edge-fade-size),var(--scroll-area-overflow-y-end)))]"
            : null,
        )}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
    </ScrollAreaPrimitive.Root>
  )
}

export { ScrollArea }
