// Command palette on Vex's cmdk, inside a Base UI dialog. Vex keeps cmdk's built-in fuzzy
// filter. The palette sits on the shared modal surface and opens instantly (it is summoned from
// the keyboard); rows highlight with the hover fill, shortcuts sit in capsules.

import { Command as CommandPrimitive } from "cmdk"
import { cn } from "cn"
import { createContext, use, useEffect, useState } from "react"
import type * as React from "react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { CheckIcon, SearchIcon } from "@/shared/ui/icons"

/** What a `CommandInput` tells its `Command`: its placeholder, the fallback accessible label. */
type CommandLabelSink = (placeholder: string) => void

const CommandLabelContext = createContext<CommandLabelSink | null>(null)

/** True inside `CommandDialog`, where the search field is the dialog's only control. */
const CommandInDialogContext = createContext(false)

/** The label a placeholder implies: "Search projects…" names the field "Search projects". */
function labelFromPlaceholder(placeholder: string): string {
  return placeholder.replace(/[.…\s]+$/u, "")
}

/**
 * The command list and its search field. cmdk names the field from `label` (it overrides any
 * `aria-label` on the input), so without one the input's placeholder becomes the label.
 */
function Command({ className, label, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  const [placeholderLabel, setPlaceholderLabel] = useState("")

  return (
    <CommandLabelContext value={setPlaceholderLabel}>
      <CommandPrimitive
        data-slot="command"
        label={label ?? (placeholderLabel || "Search")}
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-lg bg-popover p-1 text-popover-foreground",
          className,
        )}
        {...props}
      />
    </CommandLabelContext>
  )
}

/**
 * Command palette in a dialog, placed in the upper third of the window. It opens with no motion
 * by default, since ⌘K and ⌘J summon it; pass `instant={false}` for one opened by a click.
 * Keep the list mounted while it closes (gate on `onOpenChangeComplete`, not `open`), or the
 * panel collapses to a bare search field during its fade.
 */
function CommandDialog({
  title = "Command palette",
  description = "Search for a command to run",
  children,
  className,
  showCloseButton = false,
  instant = true,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  children?: React.ReactNode
  title?: string
  description?: string
  className?: string
  showCloseButton?: boolean
  /** Opens in the same frame; on by default for keyboard-summoned palettes. */
  instant?: boolean
}) {
  return (
    <Dialog {...props}>
      <DialogContent
        instant={instant}
        className={cn(
          // A column, so a list inside can take the leftover height and scroll there. The command
          // inside fills the dialog with no shape or fill of its own, so only one edge shows.
          "top-[20vh] flex max-h-105 translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-xl [&_[data-slot=command]]:rounded-none [&_[data-slot=command]]:bg-transparent",
          className,
        )}
        showCloseButton={showCloseButton}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <CommandInDialogContext value>{children}</CommandInDialogContext>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Search field at the top of the list. In a popover it rings like a field when focused; in the
 * palette dialog it is the only control and always focused, so the dialog edge is its cue.
 */
function CommandInput({
  className,
  placeholder,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  const setLabel = use(CommandLabelContext)
  const inDialog = use(CommandInDialogContext)

  useEffect(() => {
    setLabel?.(labelFromPlaceholder(placeholder ?? ""))
  }, [setLabel, placeholder])

  return (
    <div
      data-slot="command-input-wrapper"
      className={cn(
        "flex h-11 items-center gap-2 border-b border-border-light px-3",
        inDialog ? null : "rounded-t-md has-[input:focus-visible]:focus-ring-inset",
      )}
    >
      <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <CommandPrimitive.Input
        autoComplete="off"
        data-slot="command-input"
        placeholder={placeholder}
        className={cn(
          // The wrapper draws the ring (or, in the palette, the dialog edge does).
          "h-full w-full bg-transparent text-sm outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-64",
          className,
        )}
        {...props}
      />
    </div>
  )
}

/**
 * Scrollable result list. `label` is required: without it cmdk names every list "Suggestions",
 * which is what a screen reader then announces for a palette, a picker and a switcher alike.
 */
function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List> & { label: string }) {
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
        "group/command-item relative flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 text-md outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-64 data-[selected=true]:bg-hover data-[selected=true]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4",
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
        "ms-auto inline-flex h-5 items-center rounded-full bg-hover px-2 font-sans text-2xs font-medium text-foreground",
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
