// Synara's command palette (synara apps/web/src/components/ui/command.tsx) on Kriyabot's cmdk,
// inside a Base UI dialog. Synara filters with Base UI Autocomplete; Kriyabot keeps cmdk's
// built-in fuzzy filter. Rounded-2xl squircle shell on the under-surface with a light hairline
// border, a borderless search row, compact rounded rows that highlight with the hover fill, and
// capsule shortcuts.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Command as CommandPrimitive } from "cmdk"
import { cn } from "cn"
import { CheckIcon, SearchIcon } from "lucide-react"
import type * as React from "react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

/** The command list and its search field. */
function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex size-full flex-col overflow-hidden rounded-2xl bg-popover p-1 text-popover-foreground",
        className,
      )}
      {...props}
    />
  )
}

/** Command palette in a dialog, placed in the upper third of the window. */
function CommandDialog({
  title = "Command palette",
  description = "Search for a command to run",
  children,
  className,
  showCloseButton = false,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  children?: React.ReactNode
  title?: string
  description?: string
  className?: string
  showCloseButton?: boolean
}) {
  return (
    <Dialog {...props}>
      <DialogContent
        className={cn(
          // A column, so a list inside can take the leftover height and scroll there.
          "squircle top-[20vh] flex max-h-105 translate-y-0 flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 sm:max-w-xl",
          className,
        )}
        showCloseButton={showCloseButton}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** Search field at the top of the list. */
function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="flex h-11 items-center gap-2 border-b border-border-light px-3"
    >
      <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/72" />
      <CommandPrimitive.Input
        autoComplete="off"
        data-slot="command-input"
        className={cn(
          "h-full w-full bg-transparent text-sm outline-hidden placeholder:text-muted-foreground/72 disabled:cursor-not-allowed disabled:opacity-64",
          className,
        )}
        {...props}
      />
    </div>
  )
}

/** Scrollable result list. */
function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "max-h-80 scroll-py-1 overflow-x-hidden overflow-y-auto p-1 outline-none",
        className,
      )}
      {...props}
    />
  )
}

/** Shown when nothing matches. */
function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("py-6 text-center text-md text-muted-foreground", className)}
      {...props}
    />
  )
}

/** A headed group of rows. */
function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden text-foreground **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-2xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}

/** Hairline between groups. */
function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("mx-2 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

/**
 * One selectable row; a check shows when `data-checked` is set. `check={false}` drops the check
 * slot for rows that draw their own trailing content.
 */
function CommandItem({
  className,
  children,
  check = true,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & { check?: boolean }) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex min-h-8 cursor-default items-center gap-2 rounded-[0.625rem] px-2 py-1 text-md outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-64 data-[selected=true]:bg-hover data-[selected=true]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      {check ? (
        <CheckIcon
          aria-hidden="true"
          className="ms-auto opacity-0! group-has-data-[slot=command-shortcut]/command-item:hidden group-data-[checked=true]/command-item:opacity-100!"
        />
      ) : null}
    </CommandPrimitive.Item>
  )
}

/** Keyboard shortcut capsule at the end of a row. */
function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        "ms-auto inline-flex h-5 items-center rounded-full bg-foreground/5 px-2 font-sans text-2xs font-medium text-foreground/80 dark:bg-foreground/12",
        className,
      )}
      {...props}
    />
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
}
