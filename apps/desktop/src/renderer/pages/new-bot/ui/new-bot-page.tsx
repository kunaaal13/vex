// New bot: one calm column. The face on top (click it to pick another), then the name and the role,
// and a quiet line pointing to the quicker ways: Karta, or a template.

import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import { CreateBotInput } from "@kriyabot/protocol/hub-socket"
import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { AskKartaLink } from "@/features/ask-karta"
import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import { FaceField } from "@/shared/ui/face-field"

const QUIET_LINK =
  "text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground"

/** Create a bot: its face, a name and what it is for. */
export function NewBotPage() {
  const navigate = useNavigate()
  const { userId, actions } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  const create = useActionMutation({
    mutationFn: (value: CreateBotInput) => actions.createBot(CreateBotInput.parse(value)),
    onSuccess: (bot) => navigate({ to: "/bots/$botId", params: { botId: bot.id } }),
    loadingMessage: "Creating bot…",
    successMessage: "Bot created",
    errorMessage: "Could not create bot",
  })

  const form = useAppForm({
    defaultValues: {
      name: "",
      role: "",
      avatar: pickAvatar(bots.data?.map((bot) => bot.avatar) ?? []),
    },
    onSubmit: async ({ value }) => {
      await create.mutateAsync(value)
    },
  })

  const name = useSelector(form.store, (state) => state.values.name)

  const creating = create.isPending

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-xl gap-8 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="grid justify-items-center gap-1.5 text-center">
          <h1 className="font-display text-[28px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
            New bot
          </h1>
          <p className="text-md text-pretty text-muted-foreground">
            A face, a name and what it&apos;s for. You can change all of it later.
          </p>
        </header>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <fieldset className="grid gap-6" disabled={creating}>
            <div className="flex justify-center">
              <form.Field name="avatar">
                {(field) => <FaceField value={field.state.value} onChange={field.handleChange} />}
              </form.Field>
            </div>
            <form.AppField name="name" validators={{ onBlur: CreateBotInput.shape.name }}>
              {(field) => (
                <field.TextField label="Name" maxLength={40} placeholder="Scout" required />
              )}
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
            <Button type="submit" size="lg" className="w-full" disabled={creating}>
              {creating ? "Creating…" : "Create bot"}
            </Button>
          </fieldset>
        </form>

        <p className="text-center text-md text-muted-foreground">
          Or{" "}
          <AskKartaLink prompt="" className={QUIET_LINK}>
            describe it to Karta
          </AskKartaLink>{" "}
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
