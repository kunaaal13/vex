import { cn } from "cn"

import { useAppViewport } from "@/shared/hooks/use-app-viewport"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import {
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarTrigger,
} from "@/shared/ui/sidebar"
import { Skeleton } from "@/shared/ui/skeleton"

import {
  FLAT_CONTENT,
  SHELL_ROOT,
  SIDEBAR_KEY,
  SIDEBAR_SIZES,
  SidebarCollapsed,
} from "./app-shell-frame"
import { ShellSidebar, TitleBarToggle } from "./sidebar-header"

/** How many rows the rail holds before the bot and room lists arrive. */
const RAIL_ROWS = [0, 1, 2, 3]

/** The persistent search action and sidebar button before account data arrives. */
function TopBarSkeleton() {
  return (
    <div className="flex min-w-0 items-center gap-1 px-1">
      <Skeleton className="h-8 min-w-0 flex-1 rounded-md" />
      <Skeleton className="size-7 rounded-md in-data-[desktop=darwin]:hidden" />
    </div>
  )
}

/**
 * The signed-in shell's own frame — sidebar, top bar, page column — painted while the session
 * read is in flight, so a cold start shows the app instead of an empty window. It holds no
 * account and no page: the shell replaces it as soon as the session answers.
 */
export function AppShellSkeleton() {
  useAppViewport()

  const [collapsed, setCollapsed] = useStoredState(SIDEBAR_KEY, SidebarCollapsed, false)

  return (
    <SidebarProvider
      open={!collapsed}
      onOpenChange={(open) => setCollapsed(!open)}
      style={SIDEBAR_SIZES}
      className={SHELL_ROOT}
    >
      <ShellSidebar>
        <SidebarHeader className="h-(--app-header-height) justify-center py-0 in-data-[desktop=darwin]:-mt-2">
          <TopBarSkeleton />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarMenu>
              {RAIL_ROWS.map((row) => (
                <SidebarMenuItem key={row}>
                  <SidebarMenuSkeleton
                    showIcon
                    className="h-8 gap-2 rounded-md pointer-coarse:min-h-11"
                  />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
      </ShellSidebar>
      <SidebarInset className={cn("min-h-0 overflow-hidden bg-app-content", FLAT_CONTENT)}>
        {/* Phones get the shell's own header, so the frame keeps its height and its toggle. */}
        <div className="flex h-11 items-center border-b border-app-surface-divider px-2 md:hidden">
          <SidebarTrigger />
        </div>
        {/* No `data-route-view`: nothing of a page exists yet, and that mark means a page does. */}
        <div className="flex min-h-0 flex-1 flex-col" />
      </SidebarInset>
      <TitleBarToggle />
    </SidebarProvider>
  )
}
