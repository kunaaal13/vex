import { ApprovalMode } from "@vex/core/protocol/bot-socket"
import { cn } from "cn"

import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ChevronDown } from "@/shared/ui/icons"

import { APPROVAL_MODE_LOOKS, APPROVAL_MODES } from "../model/approval-modes"

/**
 * The composer's approval mode pill: Ask first, Accept edits or Don't ask for this chat. Mod+Shift+M
 * in the composer steps through them too.
 */
export function ApprovalModePicker({
  mode,
  onChange,
}: {
  mode: ApprovalMode
  onChange: (mode: ApprovalMode) => void
}) {
  const look = APPROVAL_MODE_LOOKS[mode]
  const Icon = look.icon

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Approval mode: ${look.label}`}
            title={`${look.label} (⌘/Ctrl+Shift+M to change)`}
            className={cn(
              "h-8 shrink-0 gap-1.5 rounded-full px-2.5 text-xs font-normal",
              mode === "ask" ? "text-muted-foreground hover:text-foreground" : "text-amber-500",
            )}
          />
        }
      >
        <Icon aria-hidden="true" className="size-3.5" />
        <span className="max-sm:sr-only">{look.label}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>In this chat</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(value) => {
              const picked = ApprovalMode.safeParse(value)

              if (picked.success) onChange(picked.data)
            }}
          >
            {APPROVAL_MODES.map((item) => {
              const { label, hint, icon: ItemIcon } = APPROVAL_MODE_LOOKS[item]

              return (
                <DropdownMenuRadioItem key={item} value={item} className="items-start">
                  <ItemIcon aria-hidden="true" className="mt-0.5" />
                  <span className="grid gap-0.5">
                    <span>{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </span>
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex items-center gap-3 font-normal">
          Routines and other background runs never use this.
          <DropdownMenuShortcut>⌘/Ctrl+⇧M</DropdownMenuShortcut>
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
