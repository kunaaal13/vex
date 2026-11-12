// Synara's flat button (synara apps/web/src/components/ui/button.tsx) on Base UI's useRender.
// No shadows or inset glints: solid fill, border, hover fill. Text and icon-only sizes share
// heights so they sit on one baseline; touch screens get a 44px hit area.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import type * as React from "react"

/** Class builder for Button, for links and triggers that must look like one. */
const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border font-medium whitespace-nowrap text-md transition-[color,background-color,border-color,transform] duration-100 outline-none select-none active:scale-[0.97] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 aria-invalid:border-destructive/36 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/90 active:bg-secondary/80",
        outline:
          "border-border bg-transparent text-foreground hover:bg-hover aria-expanded:bg-hover",
        ghost:
          "border-transparent bg-transparent text-text-secondary hover:bg-hover hover:text-foreground focus-visible:ring-offset-0 aria-expanded:bg-secondary aria-expanded:text-foreground",
        /** Faint filled chip for toolbar actions. */
        subtle:
          "border-transparent bg-secondary text-foreground hover:bg-hover focus-visible:ring-offset-0",
        destructive: "border-destructive bg-destructive text-white hover:bg-destructive/90",
        "destructive-outline":
          "border-border bg-popover text-destructive hover:border-destructive/32 hover:bg-destructive/4",
        /** The composer's send button: full-ink pill that grows slightly on hover. */
        prominent:
          "rounded-full border-transparent bg-foreground text-background transition-[transform,opacity] duration-150 hover:scale-105 disabled:opacity-20 disabled:hover:scale-100",
        /** Neutral round icon action beside a prominent one (composer +, mic). */
        circle:
          "rounded-full border-transparent bg-secondary text-foreground hover:bg-hover focus-visible:ring-offset-0",
        link: "border-transparent text-link underline-offset-4 hover:underline",
      },
      size: {
        chip: "h-auto gap-1 px-2 py-0.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        xs: "h-7 gap-1 rounded-sm px-[calc(--spacing(2)-1px)] text-xs sm:h-6 sm:text-2xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:h-7",
        default: "h-9 px-[calc(--spacing(3)-1px)] sm:h-8",
        lg: "h-10 px-[calc(--spacing(3.5)-1px)] sm:h-9",
        xl: "h-11 px-[calc(--spacing(4)-1px)] text-sm sm:h-10 [&_svg:not([class*='size-'])]:size-4.5",
        "icon-chip": "size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-xs": "size-7 rounded-sm sm:size-6 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 sm:size-7",
        icon: "size-9 sm:size-8",
        "icon-lg": "size-10 sm:size-9",
        "icon-xl": "size-11 sm:size-10 [&_svg:not([class*='size-'])]:size-4.5",
      },
      shape: {
        default: "",
        /** Fully rounded pill; works with every variant and size. */
        capsule: "rounded-full font-normal",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      shape: "default",
    },
  },
)

/** Kriyabot's button with Synara's variants, sizes and focus ring. `render` swaps the element. */
function Button({
  className,
  variant = "default",
  size = "default",
  shape = "default",
  render,
  ...props
}: useRender.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  // A rendered link or other element takes no button `type`.
  const type: React.ButtonHTMLAttributes<HTMLButtonElement>["type"] = render ? undefined : "button"

  const defaultProps = {
    "data-slot": "button",
    "data-variant": variant,
    "data-size": size,
    type,
    className: cn(buttonVariants({ variant, size, shape }), className),
  }

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  })
}

export { Button, buttonVariants }
