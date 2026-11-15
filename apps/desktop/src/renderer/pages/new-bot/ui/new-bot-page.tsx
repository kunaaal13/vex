import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { ORB_TAKEN_MESSAGE, type OrbLook, pickOrb } from "@vex/protocol/bot-avatars"
import { CreateBotInput } from "@vex/protocol/hub-socket"
import { errorMessage } from "@vex/shared/errors"
import { useEffect, useState } from "react"

import { AskVectorLink } from "@/features/ask-vector"
import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"

const QUIET_LINK =
  "text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground"

function draftName(name: string, role: string): string {
  return (
    name.trim() ||
    role
      .trim()
      .match(/[\p{L}\p{N}][^.!?\n]*/u)?.[0]
      ?.slice(0, 40)
      .trim() ||
    "New bot"
  )
}

/** Create a bot from its name and role. */
export function NewBotPage() {
  const navigate = useNavigate()
  const { actions } = useHubActions()
  const [preview, setPreview] = useState<{
    input: string
    avatar: OrbLook
    source: "typesafe" | "missing-key" | "unavailable"
  } | null>(null)
  const [failedInput, setFailedInput] = useState<{ input: string; message: string } | null>(null)
  const [retry, setRetry] = useState(0)

  const create = useActionMutation({
    mutationFn: (value: CreateBotInput) => actions.createBot(CreateBotInput.parse(value)),
    onSuccess: (bot) => navigate({ to: "/bots/$botId", params: { botId: bot.id } }),
    onError: (error) => {
      if (error.message.includes(ORB_TAKEN_MESSAGE)) setPreview(null)
    },
    loadingMessage: "Creating bot…",
    successMessage: "Bot created",
    errorMessage: "Could not create bot",
  })

  const form = useAppForm({
    defaultValues: {
      name: "",
      role: "",
    },
    onSubmit: async ({ value }) => {
      const input = JSON.stringify([value.name.trim(), value.role.trim()])

      if (preview?.input !== input) return

      await create.mutateAsync({
        ...value,
        name: draftName(value.name, value.role),
        avatar: preview.avatar,
      })
    },
  })

  const name = useSelector(form.store, (state) => state.values.name)
  const role = useSelector(form.store, (state) => state.values.role)
  const input = JSON.stringify([name.trim(), role.trim()])
  const hasInput = Boolean(name.trim() || role.trim())
  const current = preview?.input === input
  const failed = failedInput?.input === input

  useEffect(() => {
    if (!hasInput || current) return

    let cancelled = false
    const timer = window.setTimeout(() => {
      void actions.previewBotAvatar({ name: name.trim(), role: role.trim() }).then(
        (result) => {
          if (!cancelled) {
            setPreview({ input, ...result })
            setFailedInput(null)
          }
        },
        (cause: unknown) => {
          if (!cancelled)
            setFailedInput({ input, message: errorMessage(cause, "Could not update avatar") })
        },
      )
    }, 800)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [actions, current, hasInput, input, name, role, retry])

  const creating = create.isPending

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-xl gap-8 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="grid justify-items-center gap-1.5 text-center">
          <h1 className="font-display text-[28px] leading-tight font-medium tracking-[-0.02em] text-foreground">
            New bot
          </h1>
          <p className="text-md text-pretty text-muted-foreground">
            Name your bot or describe what it does.
          </p>
        </header>

        <div className="grid justify-items-center gap-2" aria-live="polite">
          <BotAvatar
            avatar={preview?.avatar ?? pickOrb("", "", [], "solving", "stock")}
            size={88}
            className={`transition-opacity duration-200 ${hasInput && !current ? "opacity-50" : "opacity-100"}`}
          />
          {hasInput && <span className="text-sm font-medium">{draftName(name, role)}</span>}
          {failed ? (
            <>
              <span className="text-xs text-muted-foreground">{failedInput?.message}</span>
              <button
                type="button"
                className={QUIET_LINK}
                onClick={() => {
                  setFailedInput(null)
                  setRetry((value) => value + 1)
                }}
              >
                Retry avatar
              </button>
            </>
          ) : hasInput && !current ? (
            <span className="text-xs text-muted-foreground">Updating avatar…</span>
          ) : current && preview?.source === "missing-key" ? (
            <Link to="/settings/api-keys" className={QUIET_LINK}>
              Add a TypeSafe key for automatic avatars
            </Link>
          ) : current && preview?.source === "unavailable" ? (
            <span className="text-xs text-muted-foreground">
              TypeSafe unavailable; using a default avatar
            </span>
          ) : null}
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <fieldset className="grid gap-6" disabled={creating}>
            <form.AppField name="name">
              {(field) => <field.TextField label="Name" maxLength={40} placeholder="Scout" />}
            </form.AppField>
            <form.Field name="role">
              {(field) => (
                <RoleField
                  botName={name}
                  id="role"
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  rows={6}
                  placeholder="e.g. helps me plan trips, keeps it short, checks dates with me before booking"
                />
              )}
            </form.Field>
            <Button type="submit" size="lg" className="w-full" disabled={creating || !current}>
              {creating ? "Creating…" : "Create bot"}
            </Button>
          </fieldset>
        </form>

        <p className="text-center text-md text-muted-foreground">
          Or{" "}
          <AskVectorLink prompt="" className={QUIET_LINK}>
            describe it to Vector
          </AskVectorLink>{" "}
          and it builds the bot for you, or{" "}
          <Link to="/bots/gallery" className={QUIET_LINK}>
            start from a template
          </Link>
          .
        </p>
      </div>
    </main>
  )
}
