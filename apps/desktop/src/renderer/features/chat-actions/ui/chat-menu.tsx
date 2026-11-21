import { cn } from "cn"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { MoreHorizontal, Pencil, Trash2 } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"
import { touchTargetClassName } from "@/shared/ui/touch-target"

/** Row actions must not also open or select the row they sit on. */
const keep = (event: { stopPropagation: () => void }) => event.stopPropagation()

/**
 * A chat row's ⋯ menu: rename and delete. Its trigger is hidden until the row is hovered
 * (`group` on the row) or focused, while the menu is open, and always on touch screens, where it
 * grows to a 44px target. `className` widens when it shows.
 */
export function ChatMenu({
  title,
  onRename,
  onDelete,
  className,
}: {
  title: string
  onRename: () => void
  onDelete: () => void
  className?: string
}) {
  const label = `More for ${title}`

  return (
    <DropdownMenu>
      <IconTooltip label={label}>
        <DropdownMenuTrigger
          aria-label={label}
          onClick={keep}
          onPointerDown={keep}
          onKeyDown={keep}
          className={cn(
            touchTargetClassName,
            "grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-(--motion-hover) outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 focus-visible:focus-ring data-popup-open:bg-hover data-popup-open:text-foreground data-popup-open:opacity-100 pointer-coarse:opacity-100",
            className,
          )}
        >
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-36" onClick={keep}>
        <DropdownMenuItem onSelect={onRename}>
          <Pencil aria-hidden="true" />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 aria-hidden="true" />
          Delete chat…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
