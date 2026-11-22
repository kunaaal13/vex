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
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { createAvatarPreview } from "../model/avatar-preview"
import { AvatarPreview } from "./avatar-preview"

const EMPTY_AVATAR = pickOrb("", "", [], "solving", "stock")
const CLOUD = "vex-cloud"
const BUILTIN = "built-in"
const ENGINE_LABEL = { "built-in": "Vex default", codex: "Codex", "claude-code": "Claude Code" }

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
    { value: CLOUD, label: "Vex cloud" },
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
    mutationFn: async (value: Pick<CreateBotInput, "name" | "role" | "computer">) => {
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
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto grid w-full max-w-3xl gap-6 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="grid gap-1">
          <h1 className="font-display text-xl leading-snug font-medium text-foreground">New bot</h1>
          <p className="text-md text-muted-foreground">Name your bot and describe what it does.</p>
        </header>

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
          <fieldset className="grid min-w-0 gap-4" disabled={creating}>
            <div className="grid min-w-0 gap-5">
              <div className="flex items-center gap-3">
                <AvatarPreview
                  avatar={snapshot.avatar ?? placeholder}
                  pending={snapshot.pending || (hasInput && !ready)}
                />
                <AvatarFeedback
                  source={snapshot.source ?? undefined}
                  error={snapshot.error}
                  loading={snapshot.loading}
                  disabled={creating}
                  onRetry={preview.retry}
                />
              </div>
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    label="Name"
                    maxLength={40}
                    placeholder="Scout"
                    className="bg-control dark:bg-control"
                  />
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
                    rows={4}
                    placeholder="e.g. helps me plan trips, keeps it short, checks dates with me before booking"
                  />
                )}
              </form.Field>
              <div className="flex flex-wrap items-end gap-3">
                <div className="grid min-w-0 flex-1 basis-48 gap-2">
                  <Label htmlFor="new-bot-computer">Runs on</Label>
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
                  <div className="grid min-w-0 flex-1 basis-40 gap-2">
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
              </div>
            </div>
            <div className="flex flex-col items-end gap-2 pt-2">
              <Button
                type="submit"
                size="lg"
                className="w-full disabled:border-border sm:w-auto"
                aria-describedby={!ready || !locationReady ? "create-bot-requirements" : undefined}
                disabled={creating || !ready || composing || !locationReady}
              >
                {creating ? "Creating…" : "Create bot"}
              </Button>
              {!ready || !locationReady ? (
                <p id="create-bot-requirements" className="text-end text-xs text-muted-foreground">
                  {!ready
                    ? "Add a name and role to create your bot."
                    : "Choose an available computer and engine."}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <AskVectorLink prompt="" className={QUIET_LINK}>
                  Ask Vector to create one
                </AskVectorLink>
                <Link to="/bots/gallery" className={QUIET_LINK}>
                  Browse templates
                </Link>
                <Link to="/settings/runners" className={QUIET_LINK}>
                  Connect a computer
                </Link>
              </div>
            </div>
          </fieldset>
        </form>
      </div>
    </main>
  )
}

/** Avatar feedback stays beside the preview, with a retry only when selection fails. */
export function AvatarFeedback({
  source,
  error,
  loading,
  disabled,
  onRetry,
}: {
  source: AvatarSource | undefined
  error: string | null
  loading: boolean
  disabled: boolean
  onRetry: () => void
}) {
  return (
    <div className="min-h-4 text-xs text-muted-foreground">
      <output aria-live="polite">
        {error}
        {!error && loading ? "Updating avatar…" : null}
        {!error && !loading ? avatarSourceLabel(source) : null}
      </output>
      {error ? (
        <button
          type="button"
          className={cn("ms-2", QUIET_LINK)}
          disabled={disabled}
          onClick={onRetry}
        >
          Retry avatar
        </button>
      ) : null}
    </div>
  )
}
