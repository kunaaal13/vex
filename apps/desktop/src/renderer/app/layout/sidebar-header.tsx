import { cn } from "cn"
import { type ReactNode, useLayoutEffect, useRef } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { Search } from "@/shared/ui/icons"
import { Sidebar, useSidebar } from "@/shared/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

/** Desktop navigation leaves no rail or focusable controls behind when closed. */
export function ShellSidebar({ children }: { children: ReactNode }) {
  const { state, isMobile } = useSidebar()
  const focusedInside = useRef(false)
  const hidden = !isMobile && state === "collapsed"

  useEventListener("focusin", () => {
    focusedInside.current = Boolean(
      document.activeElement?.closest('[data-slot="sidebar-container"]'),
    )
  })

  useLayoutEffect(() => {
    if (!hidden || !focusedInside.current) return

    document.querySelector<HTMLButtonElement>("[data-sidebar-reopen] button")?.focus()
  }, [hidden])

  return (
    <Sidebar
      collapsible="offcanvas"
      variant="inset"
      inert={hidden}
      className={cn("border-r border-app-surface-divider", hidden ? "invisible" : null)}
    >
      {children}
    </Sidebar>
  )
}

/** The sidebar glyph: a rounded frame with its left panel filled. */
function SidebarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect
        x="1.75"
        y="2.75"
        width="12.5"
        height="10.5"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M4.5 2.75h2v10.5h-2a2.75 2.75 0 0 1-2.75-2.75v-5A2.75 2.75 0 0 1 4.5 2.75Z"
        fill="currentColor"
      />
    </svg>
  )
}

/** The small sidebar button: the same size and glyph wherever it sits. */
function SidebarToggle({ className }: { className?: string }) {
  const { state, isMobile, toggleSidebar } = useSidebar()
  const label = !isMobile && state === "collapsed" ? "Expand sidebar" : "Collapse sidebar"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={label}
            className={cn(
              "grid size-7 pointer-coarse:size-11 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:focus-ring",
              className,
            )}
          />
        }
      >
        <SidebarGlyph className="size-4" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label} ⌘B</TooltipContent>
    </Tooltip>
  )
}

/**
 * The sidebar's top row: search and, off macOS, the sidebar button. On macOS the button sits in
 * the title bar beside the traffic lights instead (`TitleBarToggle`), so it never moves.
 */
export function SidebarTopBar({ onSearch }: { onSearch: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-1 px-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search"
              data-analytics-action="open_search"
              className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px]/4 text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
            />
          }
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Search</span>
          <kbd aria-hidden="true" className="ms-auto text-xs in-data-[desktop=darwin]:hidden">
            ⌘K
          </kbd>
        </TooltipTrigger>
        <TooltipContent side="bottom">Search ⌘K</TooltipContent>
      </Tooltip>
      <SidebarToggle className="in-data-[desktop=darwin]:hidden" />
    </div>
  )
}

/** Reopen closed navigation; macOS keeps this control beside the traffic lights at all times. */
export function TitleBarToggle() {
  const { state } = useSidebar()

  return (
    <div
      data-sidebar-reopen
      className={cn(
        "fixed top-2 left-3 z-30 hidden [-webkit-app-region:no-drag] in-data-[desktop=darwin]:left-[calc(var(--desktop-traffic-lights-width)+12px)] in-data-[desktop=darwin]:md:block",
        state === "collapsed" ? "md:block" : null,
      )}
    >
      <SidebarToggle />
    </div>
  )
}
