import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import { CreateBotInput } from "@kriyabot/protocol/hub-socket"
import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { FacePicker } from "@/shared/ui/face-picker"

/** Create a bot: pick its face, name it, tell it what it is for. */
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

  const chosen = useSelector(form.store, (state) => state.values.avatar)

  const creating = create.isPending

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-xl p-4 sm:p-8">
        <Card>
          <CardHeader className="justify-items-center text-center">
            <BotAvatar avatar={chosen} size={96} activity={creating ? "thinking" : "idle"} />
            <CardTitle>New bot</CardTitle>
            <CardDescription>
              Pick a face, give it a name, and tell it what it's for.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void form.handleSubmit().catch(() => undefined)
              }}
            >
              <fieldset className="grid gap-5" disabled={creating}>
                <form.Field name="avatar">
                  {(field) => (
                    <FacePicker value={field.state.value} onChange={field.handleChange} />
                  )}
                </form.Field>
                <form.AppField name="name" validators={{ onBlur: CreateBotInput.shape.name }}>
                  {(field) => (
                    <field.TextField label="Name" maxLength={40} placeholder="Scout" required />
                  )}
                </form.AppField>
                <form.Subscribe selector={(state) => state.values.name}>
                  {(name) => (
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
                  )}
                </form.Subscribe>
                <Button type="submit" disabled={creating}>
                  {creating ? "Creating…" : "Create bot"}
                </Button>
              </fieldset>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
