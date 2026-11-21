import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { type AvatarSource, ORB_TAKEN_MESSAGE, pickOrb } from "@vex/core/bots/avatars"
import { CreateBotInput } from "@vex/core/bots/schema"
import { RunnerEngine } from "@vex/core/protocol/runner"
import { cn } from "cn"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { AskVectorLink } from "@/features/ask-vector"
import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { createAvatarPreview } from "../model/avatar-preview"
import { AvatarPreview } from "./avatar-preview"

const EMPTY_AVATAR = pickOrb("", "", [], "solving", "stock")
const CLOUD = "vex-cloud"
const BUILTIN = "built-in"
const ENGINE_LABEL = { "built-in": "Vex default", codex: "Codex", "claude-code": "Claude Code" }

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
  const { userId, actions } = useHubActions()
  const { data: runners = [] } = useQuery(hubQueries.runners(userId))
  const { data: cloud } = useQuery(hubQueries.managedComputer(userId))
  const preview = useMemo(
    () => createAvatarPreview(actions.previewBotAvatar),
    [actions.previewBotAvatar],
  )
  const snapshot = useSyncExternalStore(preview.subscribe, preview.getSnapshot)
  const [composing, setComposing] = useState(false)
  const [location, setLocation] = useState(CLOUD)
  const [engine, setEngine] = useState<string>(BUILTIN)
  const submitting = useRef(false)
  const managedId = cloud && "runnerId" in cloud ? cloud.runnerId : null
  const cloudCli = cloud && cloud.state !== "unavailable" && cloud.state !== "removing"
  const computers = runners.filter(
    (runner) => runner.id !== managedId && !runner.outdated && runner.engines.length > 0,
  )
  const selected = computers.find((runner) => runner.id === location)
  const locationItems = [
    { value: CLOUD, label: "Vex cloud computer" },
    ...computers.map((runner) => ({ value: runner.id, label: runner.name })),
  ]
  const cloudEngines = cloudCli ? [BUILTIN, ...RunnerEngine.options] : [BUILTIN]
  const engines = location === CLOUD ? cloudEngines : (selected?.engines ?? [])
  const engineItems = engines.map((value) => ({
    value,
    label: value === BUILTIN ? ENGINE_LABEL[BUILTIN] : ENGINE_LABEL[RunnerEngine.parse(value)],
  }))
  const locationReady = engines.some((candidate) => candidate === engine)

  const create = useActionMutation({
    mutationFn: (value: Pick<CreateBotInput, "name" | "role" | "computer">) =>
      actions.createBot(
        CreateBotInput.parse({
          ...value,
          name: draftName(value.name, value.role),
          avatar: preview.avatarFor(value),
        }),
      ),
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
      if (
        submitting.current ||
        composing ||
        !locationReady ||
        !(value.name.trim() && value.role.trim())
      )
        return

      let computer: CreateBotInput["computer"]

      if (engine !== BUILTIN) {
        const engineId = RunnerEngine.parse(engine)

        computer =
          location === CLOUD
            ? { kind: "cloud", engineId }
            : { kind: "paired", runnerId: location, engineId }
      }

      submitting.current = true

      try {
        await create.mutateAsync({ ...value, computer })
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
      <PageBody width="form" className="grid gap-6">
        <PageHeader
          align="center"
          spaceAfter="none"
          title="New bot"
          description="Name your bot and describe what it does."
        />

        <div className="grid justify-items-center gap-2">
          <AvatarPreview
            avatar={snapshot.avatar ?? placeholder}
            pending={snapshot.pending || (hasInput && !ready)}
          />
          {/* One line under the avatar: the draft name, then where the avatar came from, that it is
              updating, or why it failed. Its height is held, so typing never moves the form. */}
          <div className="flex min-h-5 max-w-full flex-wrap items-baseline justify-center gap-x-2 text-center text-xs text-muted-foreground">
            {hasInput ? (
              <span className="max-w-full truncate text-sm font-medium text-foreground">
                {draftName(name, role)}
              </span>
            ) : null}
            <output aria-live="polite">
              {snapshot.error}
              {!snapshot.error && snapshot.loading ? "Updating avatar…" : null}
            </output>
            {snapshot.source && !snapshot.loading && !snapshot.error ? (
              <span>{avatarSourceLabel(snapshot.source)}</span>
            ) : null}
            {snapshot.error ? (
              <button
                type="button"
                className={QUIET_LINK}
                disabled={creating}
                onClick={preview.retry}
              >
                Try again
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
                  required
                  placeholder="e.g. helps me plan trips, keeps it short, checks dates with me before booking"
                />
              )}
            </form.Field>
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <Label htmlFor="new-bot-computer">Runs on</Label>
                <Link to="/settings/runners" className={cn("text-xs", QUIET_LINK)}>
                  Connect a computer
                </Link>
              </div>
              <Select
                value={location}
                items={locationItems}
                onValueChange={(next) => {
                  if (!next) return

                  const runner = computers.find((item) => item.id === next)

                  setLocation(next)
                  setEngine(runner?.engines[0] ?? BUILTIN)
                }}
              >
                <SelectTrigger id="new-bot-computer" className="w-full">
                  <SelectValue placeholder="Select a computer" />
                </SelectTrigger>
                <SelectContent>
                  {locationItems.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {engineItems.length > 1 ? (
              <div className="grid gap-2">
                <Label htmlFor="new-bot-engine">Engine</Label>
                <Select
                  value={engine}
                  items={engineItems}
                  onValueChange={(next) => {
                    if (next) setEngine(next)
                  }}
                >
                  <SelectTrigger id="new-bot-engine" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {engineItems.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="grid gap-2">
              <Button
                type="submit"
                size="lg"
                className="w-full"
                aria-describedby={ready ? undefined : "new-bot-needs"}
                disabled={creating || !ready || composing || !locationReady}
              >
                {creating ? "Creating…" : "Create bot"}
              </Button>
              {ready ? null : (
                <p id="new-bot-needs" className="text-center text-xs text-muted-foreground">
                  Add a name and a role to create the bot.
                </p>
              )}
            </div>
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
      </PageBody>
    </main>
  )
}
