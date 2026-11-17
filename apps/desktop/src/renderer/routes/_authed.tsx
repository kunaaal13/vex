import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"

import { AppShell } from "@/app/layout/app-shell"
import { GreetingSession } from "@/features/contextual-greetings"
import { BotConnectionProvider } from "@/shared/api/bot-connection"
import { HubProvider } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"
import { getSessionUser } from "@/shared/auth/session"
import { AlertProvider } from "@/shared/ui/alert"
import { ToastViewport } from "@/shared/ui/toast"

/** How often a running shell asks whether its session is still there, and on every return to it. */
const SESSION_RECHECK_MS = 60_000

/**
 * A session can end while a page is open: signed out elsewhere, revoked, or expired. The shell
 * then checks again and leaves, so a dead session never keeps a signed-in screen on the display.
 */
function useSessionWatched(userId: string) {
  const navigate = useNavigate()

  useEffect(() => {
    let stopped = false

    const check = async () => {
      const user = await getSessionUser().catch(() => undefined)

      // A failed read is not a sign-out; only an answer that names no session is.
      if (!stopped && user === null) await navigate({ to: "/sign-in" })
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
  }, [navigate, userId])
}

/**
 * Every signed-in page lives under this layout: its pages hold live WebSockets to the user's
 * Durable Objects.
 */
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const user = await getSessionUser()

    if (!user) throw redirect({ to: "/sign-in", search: { redirect: location.href } })

    return { user }
  },
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.bots(context.user.id)).catch(keepReadError),
  component: function AuthedLayout() {
    const { user } = Route.useRouteContext()

    useSessionWatched(user.id)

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
