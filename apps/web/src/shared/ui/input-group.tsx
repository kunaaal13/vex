// Synara's input group (synara apps/web/src/components/ui/input-group.tsx) with Kriyabot's API:
// one bordered shell around a borderless control plus inline or block addons. Focus darkens the
// shell border. Synara's click-addon-to-focus handler is left out, as in Kriyabot's current one.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Textarea } from "@/shared/ui/textarea"

/** Bordered shell that groups a control with its addons. */
function InputGroup({ className, ...props }: React.ComponentProps<"fieldset">) {
  return (
    <fieldset
      data-slot="input-group"
      className={cn(
        "group/input-group relative m-0 flex h-9 w-full min-w-0 items-center rounded-lg border border-border bg-background p-0 text-md text-foreground transition-colors outline-none sm:h-8 dark:bg-control/32 has-disabled:opacity-64 has-[[data-slot=input-group-control]:focus-visible]:border-foreground/30 has-[[data-slot][aria-invalid=true]]:border-destructive/36 has-[>textarea]:h-auto has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>[data-align=inline-start]]:[&>input]:ps-2 has-[>[data-align=inline-end]]:[&>input]:pe-2 has-[>[data-align=block-end]]:[&>input]:pt-1.5 has-[>[data-align=block-start]]:[&>input]:pb-1.5",
        className,
      )}
      {...props}
    />
  )
}

const inputGroupAddonVariants = cva(
  "flex h-auto cursor-text items-center justify-center gap-2 leading-none text-muted-foreground select-none group-data-[disabled=true]/input-group:opacity-64 [&>kbd]:rounded-[calc(var(--radius)-5px)] [&_svg]:-mx-0.5 [&_svg:not([class*='size-'])]:size-4 [&:not(:has(button))_svg:not([class*='opacity-'])]:opacity-80",
  {
    variants: {
      align: {
        "inline-start":
          "order-first ps-[calc(--spacing(3)-1px)] has-[>button]:-ms-2 has-[>kbd:last-child]:ms-[-0.35rem]",
        "inline-end":
          "order-last pe-[calc(--spacing(3)-1px)] has-[>button]:-me-2 has-[>kbd:last-child]:me-[-0.35rem]",
        "block-start":
          "order-first w-full justify-start px-[calc(--spacing(3)-1px)] pt-[calc(--spacing(3)-1px)] [.border-b]:pb-[calc(--spacing(3)-1px)]",
        "block-end":
          "order-last w-full justify-start px-[calc(--spacing(3)-1px)] pb-[calc(--spacing(3)-1px)] [.border-t]:pt-[calc(--spacing(3)-1px)]",
      },
    },
    defaultVariants: {
      align: "inline-start",
    },
  },
)

/** Icon, text, kbd or button beside the control. */
function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      {...props}
    />
  )
}

const inputGroupButtonVariants = cva("flex items-center gap-2 text-xs shadow-none", {
  variants: {
    size: {
      xs: "h-6 gap-1 rounded-[calc(var(--radius)-3px)] px-1.5 [&>svg:not([class*='size-'])]:size-3.5",
      sm: "",
      "icon-xs": "size-6 rounded-[calc(var(--radius)-3px)] p-0 has-[>svg]:p-0",
      "icon-sm": "size-7 p-0 has-[>svg]:p-0",
    },
  },
  defaultVariants: {
    size: "xs",
  },
})

/** Small ghost button sized to sit inside the group. */
function InputGroupButton({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size"> &
  VariantProps<typeof inputGroupButtonVariants>) {
  return (
    <Button
      type={type}
      data-size={size}
      variant={variant}
      className={cn(inputGroupButtonVariants({ size }), className)}
      {...props}
    />
  )
}

/** Muted inline text addon, e.g. a unit or prefix. */
function InputGroupText({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "line-clamp-1 flex items-center gap-2 leading-none text-muted-foreground [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  )
}

/** Borderless input that fills the group. */
function InputGroupInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        "h-full flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:border-0 dark:bg-transparent",
        className,
      )}
      {...props}
    />
  )
}

/** Borderless textarea that fills the group. */
function InputGroupTextarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        "min-h-20.5 flex-1 resize-none rounded-none border-0 bg-transparent py-[calc(--spacing(3)-1px)] shadow-none dark:bg-transparent",
        className,
      )}
      {...props}
    />
  )
}

export {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
  InputGroupInput,
  InputGroupTextarea,
}
