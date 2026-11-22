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
import { ChevronDown } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { createAvatarPreview } from "../model/avatar-preview"
import { AvatarPreview } from "./avatar-preview"

const EMPTY_AVATAR = pickOrb("", "", [], "solving", "stock")
const CLOUD = "vex-cloud"
const BUILTIN = "built-in"
const ENGINE_LABEL = { codex: "Codex", "claude-code": "Claude Code" }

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
  const runners = useQuery(hubQueries.runners(userId))
  const managedComputer = useQuery(hubQueries.managedComputer(userId))
  const preview = useMemo(
    () => createAvatarPreview(actions.previewBotAvatar),
    [actions.previewBotAvatar],
  )
  const snapshot = useSyncExternalStore(preview.subscribe, preview.getSnapshot)
  const [composing, setComposing] = useState(false)
  const [location, setLocation] = useState(BUILTIN)
  const [engine, setEngine] = useState<RunnerEngine | null>(null)
  const submitting = useRef(false)

  const cloud = managedComputer.data
  const managedId = cloud && "runnerId" in cloud ? cloud.runnerId : null
  const cloudCli = cloud && cloud.state !== "unavailable" && cloud.state !== "removing"
  const computers = (runners.data ?? []).filter(
    (runner) => runner.id !== managedId && !runner.outdated && runner.engines.length > 0,
  )
  const locationItems = [
    { value: BUILTIN, label: "Vex default", engines: [] },
    ...(cloudCli
      ? [{ value: CLOUD, label: "Vex cloud computer", engines: RunnerEngine.options }]
      : []),
    ...computers.map((runner) => ({
      value: runner.id,
      label: runner.name,
      engines: runner.engines,
    })),
  ]
  const selected = locationItems.find((item) => item.value === location)
  const engines = selected?.engines ?? []
  const engineItems = engines.map((value) => ({ value, label: ENGINE_LABEL[value] }))
  const engineUnavailable = engine !== null && !engines.includes(engine)
  const computerUnavailable = !selected || engineUnavailable
  const locationReady = location === BUILTIN || (engine !== null && !computerUnavailable)
  const computersLoading = runners.isPending || managedComputer.isPending
  const computersFailed = runners.isError || managedComputer.isError
  const showComputerPicker = locationItems.length > 1 || location !== BUILTIN
  const computerSummary = engine ? ENGINE_LABEL[engine] : "Choose how to run"

  // Keep the current values in the pickers when a refresh removes them. Otherwise Select can
  // fall back to its initial value before the user has a chance to choose a replacement.
  const computerOptions = selected
    ? locationItems
    : [...locationItems, { value: location, label: "Unavailable computer" }]
  const engineOptions = engineUnavailable
    ? [...engineItems, { value: engine, label: `${ENGINE_LABEL[engine]} (unavailable)` }]
    : engineItems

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

      if (engine !== null) {
        computer =
          location === CLOUD
            ? { kind: "cloud", engineId: engine }
            : { kind: "paired", runnerId: location, engineId: engine }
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
        <PageHeader align="center" spaceAfter="none" title="New bot" />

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
                  rows={4}
                  required
                  placeholder="e.g. helps me plan trips, keeps it short, checks dates with me before booking"
                />
              )}
            </form.Field>
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-sm font-medium text-foreground outline-none hover:bg-hover focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">
                  Computer options
                  {computerUnavailable ? (
                    <span className="block text-sm font-normal text-destructive group-open:hidden">
                      Selection unavailable
                    </span>
                  ) : null}
                  {selected && location !== BUILTIN && !computerUnavailable ? (
                    <span className="block text-sm font-normal break-words text-muted-foreground">
                      {selected.label} · {computerSummary}
                    </span>
                  ) : null}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
                />
              </summary>
              <div className="mt-3 grid gap-4 px-2">
                {showComputerPicker ? (
                  <div className="grid min-w-0 gap-2">
                    <Label htmlFor="new-bot-computer">Computer</Label>
                    <Select
                      value={location}
                      items={computerOptions}
                      onValueChange={(next) => {
                        const item = locationItems.find((choice) => choice.value === next)

                        if (!item) return

                        setLocation(item.value)
                        setEngine(item.value === CLOUD ? null : (item.engines[0] ?? null))
                      }}
                    >
                      <SelectTrigger
                        id="new-bot-computer"
                        aria-invalid={!selected || undefined}
                        className="w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {computerOptions.map(({ value, label }) => (
                          <SelectItem
                            key={value}
                            value={value}
                            disabled={value === location && !selected}
                          >
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                {engineItems.length > 1 || (engineUnavailable && engineItems.length > 0) ? (
                  <div className="grid min-w-0 gap-2">
                    <Label htmlFor="new-bot-engine">Run with</Label>
                    <Select
                      value={engine}
                      items={engineOptions}
                      onValueChange={(next) => {
                        const item = engineItems.find((choice) => choice.value === next)

                        if (item) setEngine(item.value)
                      }}
                    >
                      <SelectTrigger
                        id="new-bot-engine"
                        aria-invalid={engineUnavailable || undefined}
                        className="w-full"
                      >
                        <SelectValue placeholder="Choose how to run" />
                      </SelectTrigger>
                      <SelectContent>
                        {engineOptions.map(({ value, label }) => (
                          <SelectItem key={value} value={value} disabled={!engines.includes(value)}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                {computerUnavailable ? (
                  <output className="text-sm text-destructive">
                    Choose an available option or switch to Vex default.
                  </output>
                ) : null}
                {computersLoading ? (
                  <output className="text-sm text-muted-foreground">Loading computers…</output>
                ) : null}
                {computersFailed ? (
                  <output className="text-sm text-muted-foreground">
                    Could not load all computers.
                  </output>
                ) : null}
                <Link
                  to="/settings/runners"
                  className={cn("inline-flex min-h-11 w-fit items-center text-sm", QUIET_LINK)}
                >
                  Connect a computer
                </Link>
              </div>
            </details>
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
