import { cn } from "cn"

import { useDesktopUpdate } from "@/shared/hooks/use-desktop-update"
import { Button } from "@/shared/ui/button"
import { ArrowDownCircle } from "@/shared/ui/icons"
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/shared/ui/popover"

/**
 * A small "Update ready" pill in the sidebar once the desktop app has downloaded a new version.
 * Its popover shows the version and release notes, and restarts into it (asking first while bots
 * work). Left alone, the update installs on the next quit. Nothing shows in a browser.
 */
export function UpdateReady({ className }: { className?: string }) {
  const { update, restart } = useDesktopUpdate()

  if (!update) return null

  return (
    <div className={cn("flex group-data-[collapsible=icon]:justify-center", className)}>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="subtle"
              size="xs"
              corners="capsule"
              aria-label={`Update ready: Vex ${update.version}`}
            />
          }
        >
          <ArrowDownCircle className="text-brand" aria-hidden="true" />
          <span className="group-data-[collapsible=icon]:hidden">Update ready</span>
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="end"
          sideOffset={10}
          className="w-80 rounded-xl shadow-none"
        >
          <PopoverHeader>
            <PopoverTitle>Vex {update.version} is ready</PopoverTitle>
            <PopoverDescription>
              Restart to finish updating, or it installs the next time you quit.
            </PopoverDescription>
          </PopoverHeader>
          {update.notes ? (
            <p className="max-h-48 overflow-y-auto overscroll-contain text-xs whitespace-pre-line text-muted-foreground">
              {update.notes}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <PopoverClose render={<Button variant="ghost" size="sm" />}>Later</PopoverClose>
            <Button size="sm" onClick={restart}>
              Restart
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
