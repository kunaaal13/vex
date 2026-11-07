// Synara's badge (synara apps/web/src/components/ui/badge.tsx): small rounded-sm label with
// tinted status variants. Kriyabot's variant names keep working; `ghost` and `link` map onto
// the closest Synara look.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/** Class builder for Badge. */
const badgeVariants = cva(
  "relative inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-sm border border-transparent font-medium whitespace-nowrap outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background [a&]:cursor-pointer [button&]:cursor-pointer [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary: "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        outline: "border-border bg-popover text-foreground [a&]:hover:bg-hover",
        ghost: "text-muted-foreground [a&]:hover:bg-hover",
        link: "text-link underline-offset-4 [a&]:hover:underline",
        /** Solid red, for counts that need action. */
        destructive: "bg-destructive text-white [a&]:hover:bg-destructive/90",
        error: "bg-destructive/8 text-destructive dark:bg-destructive/16",
        success: "bg-success/8 text-success dark:bg-success/16",
        warning: "bg-warning/8 text-warning dark:bg-warning/16",
        info: "bg-info/8 text-info-foreground dark:bg-info/16",
      },
      size: {
        sm: "h-5 min-w-5 rounded-[0.25rem] px-[calc(--spacing(1)-1px)] text-2xs sm:h-4 sm:min-w-4 sm:text-3xs",
        default:
          "h-5.5 min-w-5.5 px-[calc(--spacing(1)-1px)] text-xs sm:h-4.5 sm:min-w-4.5 sm:text-2xs",
        lg: "h-6.5 min-w-6.5 px-[calc(--spacing(1.5)-1px)] text-md sm:h-5.5 sm:min-w-5.5 sm:text-xs",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

/** A short label or count. `render` swaps the element, e.g. to make a link look like a badge. */
function Badge({
  className,
  variant = "default",
  size = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  const defaultProps = {
    "data-slot": "badge",
    "data-variant": variant,
    className: cn(badgeVariants({ variant, size }), className),
  }

  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(defaultProps, props),
    render,
  })
}

export { Badge, badgeVariants }
