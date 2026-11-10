import { createFileRoute, redirect } from "@tanstack/react-router"

import { AppShell } from "@/app/layout/app-shell"
import { HubProvider } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { getSessionUser } from "@/shared/auth/session.functions"
import { AlertProvider } from "@/shared/ui/alert"
import { ToastViewport } from "@/shared/ui/toast"

/**
 * Every signed-in page lives under this layout. Client-rendered: its pages hold live WebSockets
 * to the user's Durable Objects, which SSR cannot open.
 */
export const Route = createFileRoute("/_authed")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const user = await getSessionUser()

    if (!user) throw redirect({ to: "/sign-in", search: { redirect: location.href } })

    return { user }
  },
  loader: ({ context }) => context.queryClient.query(hubQueries.bots(context.user.id)),
  component: function AuthedLayout() {
    const { user } = Route.useRouteContext()

    return (
      <HubProvider key={user.id} userId={user.id}>
        <AlertProvider>
          <AppShell user={user} />
          <ToastViewport />
        </AlertProvider>
      </HubProvider>
    )
  },
})
