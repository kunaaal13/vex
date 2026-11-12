import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card"
import { cn } from "cn"

import { floatingMotionClassName, floatingSurfaceClassName } from "@/shared/ui/popover"

/** A card that opens on hover or focus (Base UI PreviewCard), for detail behind a compact control. */
function HoverCard({ ...props }: PreviewCardPrimitive.Root.Props) {
  return <PreviewCardPrimitive.Root data-slot="hover-card" {...props} />
}

/** What opens the card; opens after a short pause, closes a moment after the pointer leaves. */
function HoverCardTrigger({
  delay = 150,
  closeDelay = 100,
  ...props
}: PreviewCardPrimitive.Trigger.Props) {
  return (
    <PreviewCardPrimitive.Trigger
      data-slot="hover-card-trigger"
      delay={delay}
      closeDelay={closeDelay}
      {...props}
    />
  )
}

/** The card: the shared frosted surface, beside its trigger. */
function HoverCardContent({
  className,
  side = "right",
  align = "end",
  sideOffset = 8,
  children,
  ...props
}: PreviewCardPrimitive.Popup.Props &
  Pick<PreviewCardPrimitive.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <PreviewCardPrimitive.Portal>
      <PreviewCardPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="z-50"
      >
        <PreviewCardPrimitive.Popup
          data-slot="hover-card-content"
          className={cn(
            "w-64 rounded-xl p-2.5 text-xs outline-none",
            floatingSurfaceClassName,
            floatingMotionClassName,
            className,
          )}
          {...props}
        >
          {children}
        </PreviewCardPrimitive.Popup>
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardContent, HoverCardTrigger }
