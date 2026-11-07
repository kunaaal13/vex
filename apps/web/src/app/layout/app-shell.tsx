import { type BotStatus, botStatus, needsYouCount } from "@kriyabot/chat/inbox"
import { engineById } from "@kriyabot/engines/catalog"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link, Outlet, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import {
  Inbox,
  LogOut,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react"
import { useState } from "react"
import { z } from "zod"

import { useHub } from "@/shared/api/hub"
import { authClient } from "@/shared/auth/auth-client"
import type { SessionUser } from "@/shared/auth/session.functions"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"

import { CommandPalette } from "./command-palette"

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
  const needsYou = needsYouCount(state.inbox)
  const [paletteOpen, setPaletteOpen] = useState(false)

  async function onInvite() {
    try {
      const link = await mintInviteLink()

      await navigator.clipboard.writeText(link).catch(() => undefined)

      setNotice(`Invite link copied (works once): ${link}`)
    } catch (cause) {
      setNotice(errorMessage(cause, "Could not create an invite"))
    }
  }

  async function onSignOut() {
    await authClient.signOut()

    await navigate({ to: "/sign-in" })
  }

  return (
    <div className="flex h-svh overflow-hidden">
      <aside className="flex w-64 shrink-0 flex-col border-r bg-muted/30 max-md:w-16">
        <div className="flex items-center justify-between gap-2 px-3 py-3 max-md:justify-center">
          <Link to="/" className="flex items-center gap-2 px-1 max-md:hidden">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-lg bg-foreground text-xs font-bold text-background"
            >
              K
            </span>
            <span className="font-semibold tracking-tight">Kriyabot</span>
          </Link>
          <Button asChild variant="ghost" size="icon" aria-label="New bot" title="New bot">
            <Link to="/">
              <Plus aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <div className="px-2 pb-2">
          <Link
            to="/inbox"
            title="Inbox"
            className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-accent max-md:justify-center"
            activeProps={ACTIVE_BOT}
          >
            <span className="relative grid size-8 shrink-0 place-items-center">
              <Inbox className="size-4" aria-hidden="true" />
              {needsYou > 0 ? (
                <span className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-background md:hidden">
                  {needsYou}
                </span>
              ) : null}
            </span>
            <span className="flex-1 font-medium max-md:hidden">Inbox</span>
            {needsYou > 0 ? (
              <span
                className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-600 max-md:hidden dark:text-amber-400"
                aria-label={`${needsYou} need you`}
              >
                {needsYou}
              </span>
            ) : null}
          </Link>
        </div>

        <p className="px-4 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase max-md:hidden">
          Bots
        </p>
        <nav className="relative flex-1 space-y-0.5 overflow-y-auto px-2" aria-label="Bots">
          {state.bots === null ? (
            <Delayed>
              <p className="px-2 py-1 text-sm text-muted-foreground max-md:hidden">Loading…</p>
            </Delayed>
          ) : null}
          {state.bots?.length === 0 ? (
            <p className="px-2 py-1 text-sm text-muted-foreground max-md:hidden">
              No bots yet. Create your first one.
            </p>
          ) : null}
          {state.bots?.map((bot) => (
            <Link
              key={bot.id}
              to="/bots/$botId"
              params={{ botId: bot.id }}
              title={bot.name}
              className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent max-md:justify-center"
              activeProps={ACTIVE_BOT}
            >
              <span className="relative shrink-0">
                <BotAvatar avatar={bot.avatar} size={32} />
                <StatusDot status={botStatus(state.inbox, bot.id)} />
              </span>
              <span className="min-w-0 max-md:hidden">
                <span className="block truncate text-sm font-medium">{bot.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {engineById(bot.engineId)?.label.split(" (")[0] ?? bot.engineId}
                </span>
              </span>
            </Link>
          ))}

          <div className="flex items-center justify-between px-2 pt-4 pb-1 max-md:justify-center">
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase max-md:hidden">
              Rooms
            </p>
            <Button asChild variant="ghost" size="icon-xs" aria-label="New room" title="New room">
              <Link to="/rooms/new">
                <Plus aria-hidden="true" />
              </Link>
            </Button>
          </div>
          {state.rooms?.map((room) => (
            <Link
              key={room.id}
              to="/rooms/$roomId"
              params={{ roomId: room.id }}
              title={room.name}
              className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent max-md:justify-center"
              activeProps={ACTIVE_BOT}
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">
                <UsersRound className="size-4 text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="min-w-0 max-md:hidden">
                <span className="block truncate text-sm font-medium">{room.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {room.botIds
                    .flatMap((id) => state.bots?.find((bot) => bot.id === id)?.name ?? [])
                    .join(", ")}
                </span>
              </span>
            </Link>
          ))}
        </nav>

        <div className="grid gap-0.5 border-t p-2">
          <FooterButton
            icon={Search}
            label="Search (⌘K / Ctrl K)"
            onClick={() => setPaletteOpen(true)}
          />
          <FooterLink to="/settings" icon={Settings} label="Settings" />
          <FooterButton icon={UserPlus} label="Invite someone" onClick={() => void onInvite()} />
          <div className="mt-1 flex items-center gap-2 rounded-lg px-2 py-1.5 max-md:justify-center">
            <span
              aria-hidden="true"
              className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium uppercase"
            >
              {user.email.slice(0, 1)}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-md:hidden">
              {user.email}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Sign out"
              title="Sign out"
              className="max-md:hidden"
              onClick={() => void onSignOut()}
            >
              <LogOut aria-hidden="true" />
            </Button>
          </div>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {notice || state.error ? (
          <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs">
            <p className="min-w-0 flex-1 break-all text-muted-foreground">
              {notice ?? state.error}
            </p>
            {notice ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Dismiss"
                onClick={() => setNotice(null)}
              >
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}
        <Outlet />
      </div>
      <CommandPalette userId={user.id} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  )
}

const ACTIVE_BOT = { className: "bg-accent" }

const FOOTER_ITEM =
  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:justify-center"

function FooterLink({
  to,
  icon: Icon,
  label,
}: {
  to: "/settings"
  icon: LucideIcon
  label: string
}) {
  return (
    <Link to={to} title={label} className={FOOTER_ITEM} activeProps={ACTIVE_BOT}>
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="max-md:sr-only">{label}</span>
    </Link>
  )
}

function FooterButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
}) {
  return (
    <button type="button" title={label} className={FOOTER_ITEM} onClick={onClick}>
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="max-md:sr-only">{label}</span>
    </button>
  )
}

const STATUS: Record<Exclude<BotStatus, null>, { label: string; dot: string }> = {
  waiting: { label: "Waiting on you", dot: "bg-amber-500" },
  working: { label: "Working", dot: "bg-emerald-500 animate-pulse" },
  unread: { label: "New reply", dot: "bg-sky-500" },
}

/** A bot's state on its sidebar avatar: waiting on you, working, or a new reply. */
function StatusDot({ status }: { status: BotStatus }) {
  if (status === null) return null

  return (
    <span
      title={STATUS[status].label}
      className={cn(
        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
        STATUS[status].dot,
      )}
    >
      <span className="sr-only">{STATUS[status].label}</span>
    </span>
  )
}
