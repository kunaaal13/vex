import { Link, Outlet, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"

import { useHub } from "@/shared/api/hub"
import { authClient } from "@/shared/auth/auth-client"
import type { SessionUser } from "@/shared/auth/session.functions"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"

const InviteResponse = z.object({ code: z.string() })

/** Mints an invite link; the server answers 403 unless the user is an owner or admin. */
async function mintInviteLink(): Promise<string> {
  const response = await fetch("/api/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })

  if (!response.ok) {
    throw new Error(
      response.status === 403 ? "Only owners can invite" : "Could not create an invite",
    )
  }

  const { code } = InviteResponse.parse(await response.json())

  return `${window.location.origin}/sign-up?invite=${code}`
}

/** The signed-in app: the bot roster on the left, the selected screen on the right. */
export function AppShell({ user }: { user: SessionUser }) {
  const navigate = useNavigate()
  const { state } = useHub()
  const [notice, setNotice] = useState<string | null>(null)

  async function onInvite() {
    try {
      const link = await mintInviteLink()

      await navigator.clipboard.writeText(link).catch(() => undefined)

      setNotice(`Invite link copied (works once): ${link}`)
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "Could not create an invite")
    }
  }

  async function onSignOut() {
    await authClient.signOut()

    await navigate({ to: "/sign-in" })
  }

  return (
    <div className="flex h-svh">
      <aside className="flex w-64 shrink-0 flex-col border-r max-md:w-20">
        <div className="flex items-center justify-between p-4 max-md:justify-center">
          <span className="font-semibold tracking-tight max-md:hidden">Kriyabot</span>
          <Button asChild size="sm" variant="outline">
            <Link to="/">New</Link>
          </Button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-2" aria-label="Bots">
          {state.bots === null ? (
            <p className="px-2 text-sm text-muted-foreground max-md:hidden">Loading…</p>
          ) : null}
          {state.bots?.map((bot) => (
            <Link
              key={bot.id}
              to="/bots/$botId"
              params={{ botId: bot.id }}
              className="flex items-center gap-3 rounded-lg p-2 hover:bg-accent max-md:justify-center"
              activeProps={{ className: "bg-accent" }}
            >
              <BotAvatar avatar={bot.avatar} size={36} />
              <span className="min-w-0 max-md:hidden">
                <span className="block truncate text-sm font-medium">{bot.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {bot.role || "No role yet"}
                </span>
              </span>
            </Link>
          ))}
        </nav>

        <div className="grid gap-1 border-t p-2">
          <p className="truncate px-2 text-xs text-muted-foreground max-md:hidden">{user.email}</p>
          <Button asChild variant="ghost" size="sm">
            <Link to="/settings">Settings</Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void onInvite()}>
            Invite
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void onSignOut()}>
            Sign out
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {notice || state.error ? (
          <p className="border-b px-4 py-2 text-xs break-all text-muted-foreground">
            {notice ?? state.error}
          </p>
        ) : null}
        <Outlet />
      </div>
    </div>
  )
}
