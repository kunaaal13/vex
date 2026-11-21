import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"

import { useAppAnalytics } from "@/app/analytics/app-analytics"
import { AppShell } from "@/app/layout/app-shell"
import { AppShellSkeleton } from "@/app/layout/app-shell-skeleton"
import { RootError } from "@/app/layout/route-error"
import { GreetingSession } from "@/features/contextual-greetings"
import { BotConnectionProvider } from "@/shared/api/bot-connection"
import { HubProvider } from "@/shared/api/hub"
import { getSessionUser, type SessionUser } from "@/shared/auth/session"
import { signInRoute } from "@/shared/lib/return-to"
import { AlertProvider } from "@/shared/ui/alert"
import { ToastViewport } from "@/shared/ui/toast"

/** How often a running shell asks whether its session is still there, and on every return to it. */
const SESSION_RECHECK_MS = 60_000

/**
 * A session can end while a page is open: signed out elsewhere, revoked, or expired. The shell
 * then checks again and leaves, or reloads if the browser now holds a different account or role.
 */
function useSessionWatched(userId: string, role: SessionUser["role"]) {
  const navigate = useNavigate()

  useEffect(() => {
    let stopped = false

    const check = async () => {
      // A hidden window learns about a lost session when it is shown again, not by polling.
      if (document.visibilityState !== "visible") return

      const user = await getSessionUser({ fresh: true }).catch(() => undefined)

      if (stopped) return

      if (user === null) {
        await navigate(signInRoute())

        return
      }

      // A full reload drops sockets and cached data owned by the previous session.
      if (user && (user.id !== userId || user.role !== role)) window.location.reload()
    }

    const timer = setInterval(() => void check(), SESSION_RECHECK_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") void check()
    }

    document.addEventListener("visibilitychange", onVisible)

    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [navigate, userId, role])
}

/**
 * Every signed-in page lives under this layout: its pages hold live WebSockets to the user's
 * Durable Objects.
 */
export const Route = createFileRoute("/_authed")({
  /**
   * The session read is the gate every page waits on, so the shell's frame — sidebar, top bar,
   * page column — paints while it is in flight, and the shell replaces it the moment it answers.
   * This component stays in the route's eager module (it is not one of the router's code-split
   * groups), which is what lets it paint before the session round trip finishes.
   */
  pendingComponent: AppShellSkeleton,
  // The shell itself failed, so there is no shell to fail inside: the whole window.
  errorComponent: RootError,
  pendingMs: 0,
  pendingMinMs: 0,
  beforeLoad: async ({ location }) => {
    const user = await getSessionUser()

    if (!user) throw redirect(signInRoute(location.href))

    return { user }
  },
  component: function AuthedLayout() {
    const { user } = Route.useRouteContext()

    useSessionWatched(user.id, user.role)
    useAppAnalytics(user.analytics)

    return (
      <BotConnectionProvider key={user.id} userId={user.id}>
        <HubProvider userId={user.id}>
          <GreetingSession />
          <AlertProvider>
            <AppShell user={user} />
            <ToastViewport />
          </AlertProvider>
        </HubProvider>
      </BotConnectionProvider>
    )
  },
})
