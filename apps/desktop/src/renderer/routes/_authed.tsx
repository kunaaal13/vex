import { createFileRoute, redirect } from "@tanstack/react-router"

import { AppShell } from "@/app/layout/app-shell"
import { GreetingSession } from "@/features/contextual-greetings"
import { BotConnectionProvider } from "@/shared/api/bot-connection"
import { HubProvider } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"
import { getSessionUser } from "@/shared/auth/session"
import { AlertProvider } from "@/shared/ui/alert"
import { ToastViewport } from "@/shared/ui/toast"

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
