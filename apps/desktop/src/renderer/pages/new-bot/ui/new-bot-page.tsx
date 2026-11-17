import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { type AvatarSource, ORB_TAKEN_MESSAGE, pickOrb } from "@vex/core/protocol/bot-avatars"
import { CreateBotInput } from "@vex/core/protocol/hub-socket"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { AskVectorLink } from "@/features/ask-vector"
import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"

import { createAvatarPreview } from "../model/avatar-preview"
import { AvatarPreview } from "./avatar-preview"

const EMPTY_AVATAR = pickOrb("", "", [], "solving", "stock")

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

/** Short, honest text for where a previewed avatar came from. */
export function avatarSourceLabel(source: AvatarSource | undefined): string {
  switch (source) {
    case "byok":
      return "AI pick · your key"
    case "platform":
      return "AI pick"
    case "missing-key":
      return "Classic pick"
    case "unavailable":
      return "Classic pick · AI unavailable"
    case "no-fit":
      return "Classic pick · no close style"
    default:
      return ""
  }
}

/** Create a bot from its name and role. */
export function NewBotPage() {
  const navigate = useNavigate()
  const { actions } = useHubActions()
  const preview = useMemo(
    () => createAvatarPreview(actions.previewBotAvatar),
    [actions.previewBotAvatar],
  )
  const snapshot = useSyncExternalStore(preview.subscribe, preview.getSnapshot)
  const [composing, setComposing] = useState(false)
  const submitting = useRef(false)

  const create = useActionMutation({
    mutationFn: async (value: Pick<CreateBotInput, "name" | "role">) => {
      const avatar = await preview.flush(value)

      return actions.createBot(
        CreateBotInput.parse({
          ...value,
          name: draftName(value.name, value.role),
          avatar,
        }),
      )
    },
    onSuccess: (bot) => navigate({ to: "/bots/$botId", params: { botId: bot.id } }),
    onError: (error) => {
      if (error.message.includes(ORB_TAKEN_MESSAGE)) preview.retry()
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
      if (submitting.current || composing || !(value.name.trim() && value.role.trim())) return

      submitting.current = true

      try {
        await create.mutateAsync(value)
      } finally {
        submitting.current = false
      }
    },
  })

  const name = useSelector(form.store, (state) => state.values.name)
  const role = useSelector(form.store, (state) => state.values.role)
  const hasInput = Boolean(name.trim() || role.trim())
  const ready = Boolean(name.trim() && role.trim())

  useEffect(() => {
    preview.start()

    return () => preview.stop()
  }, [preview])

  useEffect(() => {
    preview.update({ name, role }, composing)
  }, [preview, name, role, composing])

  const placeholder = useMemo(
    () => (hasInput ? pickOrb(name.trim(), role.trim(), []) : EMPTY_AVATAR),
    [hasInput, name, role],
  )
  const creating = create.isPending

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-xl gap-8 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="grid justify-items-center gap-1.5 text-center">
          <h1 className="font-display text-[28px] leading-tight font-medium tracking-[-0.02em] text-foreground">
            New bot
          </h1>
          <p className="text-md text-pretty text-muted-foreground">
            Name your bot and describe what it does.
          </p>
        </header>

        <div className="grid justify-items-center gap-2">
          <AvatarPreview
            avatar={snapshot.avatar ?? placeholder}
            pending={snapshot.pending || (hasInput && !ready)}
          />
          <div className="min-h-5 text-center text-xs text-muted-foreground">
            {snapshot.source && !snapshot.loading && !snapshot.error
              ? avatarSourceLabel(snapshot.source)
              : null}
          </div>
          <span className="h-5 max-w-full truncate text-sm font-medium">
            {hasInput ? draftName(name, role) : "\u00a0"}
          </span>
          <div className="min-h-10 text-center text-xs text-muted-foreground">
            <output className="block" aria-live="polite">
              {snapshot.error}
              {!snapshot.error && snapshot.loading ? "Updating avatar…" : null}
            </output>
            {snapshot.error ? (
              <button
                type="button"
                className={QUIET_LINK}
                disabled={creating}
                onClick={preview.retry}
              >
                Retry avatar
              </button>
            ) : null}
          </div>
        </div>

        <form
          onCompositionStartCapture={() => {
            preview.update(form.state.values, true)
            setComposing(true)
          }}
          onCompositionEndCapture={() => setComposing(false)}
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
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={creating || !ready || composing}
            >
              {creating ? "Creating…" : "Create bot"}
            </Button>
          </fieldset>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-md">
          <AskVectorLink prompt="" className={QUIET_LINK}>
            Ask Vector to create one
          </AskVectorLink>
          <Link to="/bots/gallery" className={QUIET_LINK}>
            Browse templates
          </Link>
        </div>
      </div>
    </main>
  )
}
