import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { LoginPrompt } from "@vex/core/engines/cli-login"
import type { LoginEngineId } from "@vex/core/engines/login-schema"
import { errorMessage } from "@vex/core/shared/errors"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { cn } from "cn"
import { type FormEvent, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useAbortable } from "@/shared/hooks/use-abortable"
import { useAsyncPoll } from "@/shared/hooks/use-async-poll"
import { desktopBridge } from "@/shared/lib/desktop"
import { formText } from "@/shared/lib/form-data"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Box, Check, Copy, ExternalLink, Loader2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { SettingsCard, SettingsRow } from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

import { SettingsHeader } from "./settings-layout"

type SandboxStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok"; text: string }
  | { kind: "failed"; text: string }

type Login =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; prompt: LoginPrompt }
  | { kind: "submitting"; prompt: LoginPrompt }
  | { kind: "done" }
  | { kind: "failed"; text: string }

/** One subscription engine whose sign-in Vex drives. Data: add an engine by adding a row. */
interface EngineCard {
  engineId: LoginEngineId
  name: string
  description: string
  plan: string
  provider: ApiKeyProvider
}

const ENGINE_CARDS: readonly EngineCard[] = [
  {
    engineId: "claude-code",
    name: "Claude Code",
    description: "Anthropic's coding agent on your Claude Pro or Max plan.",
    plan: "Claude",
    provider: "claude-auth",
  },
  {
    engineId: "codex",
    name: "Codex",
    description: "OpenAI's coding agent on your ChatGPT plan.",
    plan: "ChatGPT",
    provider: "codex-auth",
  },
]

const POLL_MS = 3000

/** Subscription engines: sign in to each CLI inside the user's sandbox, and check the sandbox. */
export function EnginesPage() {
  if (!desktopBridge()) {
    return (
      <>
        <SettingsHeader
          title="Models & Plans"
          description="Use Workers AI or bring your own model."
        />
        <SettingsCard>
          <SettingsRow
            title="API keys"
            description="Add a key for your model provider."
            control={
              <Button variant="outline" render={<Link to="/settings/api-keys" />}>
                Add a key
              </Button>
            }
          />
          <SettingsRow
            title="ChatGPT and Claude plans"
            description="Connect a machine and sign in to Codex or Claude Code on it."
            control={
              <Button variant="outline" render={<Link to="/settings/runners" />}>
                Connect a machine
              </Button>
            }
          />
        </SettingsCard>
      </>
    )
  }

  return (
    <>
      <SettingsHeader
        title="Models & Plans"
        description="Run bots on your own subscriptions, signed in through each vendor's own login."
      />
      <SettingsCard>
        <SettingsRow
          title="API keys"
          description="A key from any provider, billed by use, for when a plan is not connected."
          control={
            <Button variant="outline" render={<Link to="/settings/api-keys" />}>
              Add a key
            </Button>
          }
        />
      </SettingsCard>
      <SettingsCard>
        {ENGINE_CARDS.map((engine) => (
          <EngineLoginCard key={engine.engineId} engine={engine} />
        ))}
      </SettingsCard>
    </>
  )
}

function EngineLoginCard({ engine }: { engine: EngineCard }) {
  const { userId, actions } = useHubActions()
  const keys = useQuery(hubQueries.apiKeys(userId))

  const [login, setLogin] = useState<Login>({ kind: "idle" })

  const signedIn = keys.data?.some((key) => key.provider === engine.provider) ?? false
  const waiting = login.kind === "waiting"

  /** Each sign-in step retires the previous one, so an older response cannot overwrite it. */
  const attempts = useAbortable()

  // While the user signs in, ask the hub every few seconds how it stands. For a device code this
  // is how success shows up; for a pasted code it only catches expiry.
  async function poll(polling: AbortSignal) {
    const attempt = attempts.signal()
    const stale = () => polling.aborted || attempt.aborted

    try {
      const result = await actions.engineLoginStatus(engine.engineId)

      if (stale()) return

      if (result.state === "done") setLogin({ kind: "done" })
      else if (result.state === "failed") setLogin({ kind: "failed", text: result.error })
      else if (result.state === "none") {
        setLogin({ kind: "failed", text: "The sign-in stopped; start again" })
      }
    } catch (cause) {
      if (!stale()) setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
    }
  }

  useAsyncPoll(poll, waiting ? POLL_MS : null)

  async function onSignIn() {
    const attempt = attempts.restart()

    setLogin({ kind: "starting" })

    try {
      const prompt = await actions.startEngineLogin(engine.engineId)

      if (!attempt.aborted) setLogin({ kind: "waiting", prompt })
    } catch (cause) {
      if (!attempt.aborted)
        setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
    }
  }

  async function onSubmitCode(prompt: LoginPrompt, code: string) {
    const attempt = attempts.restart()

    setLogin({ kind: "submitting", prompt })

    try {
      const result = await actions.submitEngineLogin(engine.engineId, code)

      if (attempt.aborted) return

      setLogin(
        result.state === "done"
          ? { kind: "done" }
          : {
              kind: "failed",
              text: result.state === "failed" ? result.error : "Sign-in did not finish",
            },
      )
    } catch (cause) {
      if (!attempt.aborted)
        setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
    }
  }

  const active = login.kind === "waiting" || login.kind === "submitting"
  const starting = login.kind === "starting"

  const actionLabel = signedIn ? "Sign in again" : `Sign in with ${engine.plan}`

  const showNotes = active || login.kind === "done" || login.kind === "failed"

  return (
    <SettingsRow
      leading={<EngineLogo engine={engine.engineId} />}
      title={engine.name}
      description={engine.description}
      status={
        keys.isPending ? (
          "Loading…"
        ) : keys.isError ? (
          "Status unknown"
        ) : (
          <StatusPill signedIn={signedIn} />
        )
      }
      control={
        active ? null : (
          <Button
            variant={signedIn ? "outline" : "default"}
            disabled={starting || !keys.isSuccess}
            onClick={() => void onSignIn()}
          >
            {starting ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            {starting ? "Starting…" : actionLabel}
          </Button>
        )
      }
    >
      {keys.error ? (
        <div className="flex items-center gap-3 pt-2">
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(keys.error, "Could not load sign-in status.")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void keys.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}
      {showNotes ? (
        <div className="mt-3 grid gap-4">
          {active && login.prompt.kind === "device" ? (
            <DeviceCodeSteps prompt={login.prompt} />
          ) : null}
          {active && login.prompt.kind === "paste" ? (
            <PasteCodeSteps
              prompt={login.prompt}
              plan={engine.plan}
              submitting={login.kind === "submitting"}
              onSubmit={(code) => void onSubmitCode(login.prompt, code)}
            />
          ) : null}
          {login.kind === "done" ? (
            <p className="text-sm text-muted-foreground">
              Signed in. Bots on {engine.name} will use this login.
            </p>
          ) : null}
          {login.kind === "failed" ? (
            <p className="text-sm text-destructive" role="alert">
              {login.text}
            </p>
          ) : null}
        </div>
      ) : null}
    </SettingsRow>
  )
}

/** Signed in or not, as a dot and a word (green when signed in). */
function StatusPill({ signedIn }: { signedIn: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        signedIn ? "text-success" : "text-muted-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", signedIn ? "bg-success" : "bg-muted-foreground/50")}
      />
      {signedIn ? "Signed in" : "Not signed in"}
    </span>
  )
}

function SignInLink({ url, label }: { url: string; label: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="justify-self-start"
      render={
        <a href={url} target="_blank" rel="noreferrer">
          {label}
          <ExternalLink aria-hidden="true" />
        </a>
      }
    />
  )
}

/** Device code (Codex): open the vendor's page, type the code shown here, wait. */
function DeviceCodeSteps({ prompt }: { prompt: LoginPrompt }) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    await navigator.clipboard.writeText(prompt.code ?? "")
    setCopied(true)
  }

  return (
    <ol className="grid gap-4 rounded-lg border bg-secondary p-4 text-sm">
      <li className="grid gap-2">
        <span className="font-medium">1. Open the sign-in page and log in to ChatGPT</span>
        <SignInLink url={prompt.url} label={prompt.url.replace(/^https:\/\//, "")} />
      </li>
      <li className="grid gap-2">
        <span className="font-medium">2. Enter this one-time code</span>
        <span className="flex items-center gap-2">
          <code className="rounded-md border bg-background px-3 py-1.5 font-mono text-lg tracking-[0.3em]">
            {prompt.code}
          </code>
          <IconTooltip label="Copy code">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Copy code"
              onClick={() => void onCopy()}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </Button>
          </IconTooltip>
        </span>
      </li>
      <li className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Waiting for you to finish… the code expires in 15 minutes.
      </li>
      <li className="text-xs text-muted-foreground">
        If ChatGPT asks you to enable device code sign-in, turn it on in{" "}
        <a
          className="underline underline-offset-4"
          href="https://chatgpt.com/#settings/Security"
          target="_blank"
          rel="noreferrer"
        >
          ChatGPT Security settings
        </a>
        , then start again here.
      </li>
    </ol>
  )
}

/** Pasted code (Claude): open the vendor's page, approve, bring back the code it shows. */
function PasteCodeSteps({
  prompt,
  plan,
  submitting,
  onSubmit,
}: {
  prompt: LoginPrompt
  plan: string
  submitting: boolean
  onSubmit: (code: string) => void
}) {
  function onForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    onSubmit(formText(new FormData(event.currentTarget), "code"))
  }

  return (
    <ol className="grid gap-4 rounded-lg border bg-secondary p-4 text-sm">
      <li className="grid gap-2">
        <span className="font-medium">
          1. Open the sign-in page and approve with your {plan} account
        </span>
        <SignInLink url={prompt.url} label={`Open ${plan} sign-in`} />
      </li>
      <li className="grid gap-2">
        <span className="font-medium">2. Paste the code the page shows you</span>
        <form className="flex gap-2" onSubmit={onForm}>
          <Input
            name="code"
            aria-label="Sign-in code"
            autoComplete="off"
            placeholder="Code from the sign-in page"
            className="font-mono"
            required
            minLength={4}
          />
          <Button type="submit" disabled={submitting}>
            {submitting ? <Loader2 className="animate-spin" aria-label="Signing in" /> : "Finish"}
          </Button>
        </form>
        <span className="text-xs text-muted-foreground">
          This one-time code only finishes the sign-in. It is not your password.
        </span>
      </li>
    </ol>
  )
}

/** Check the private environment used for subscription sign-ins. */
export function SandboxCard() {
  const { actions } = useHubActions()

  const [status, setStatus] = useState<SandboxStatus>({ kind: "idle" })

  async function onCheck() {
    setStatus({ kind: "checking" })

    try {
      const result = await actions.checkSandbox()

      setStatus({ kind: "ok", text: `Running · ${result.codex} · ${result.claude}` })
    } catch (cause) {
      setStatus({ kind: "failed", text: errorMessage(cause, "Sandbox failed") })
    }
  }

  const checking = status.kind === "checking"

  return (
    <SettingsRow
      leading={<Box aria-hidden="true" />}
      title="Sandbox"
      description="Checks the private environment used by your subscriptions."
      control={
        <Button variant="outline" disabled={checking} onClick={() => void onCheck()}>
          {checking ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {checking ? "Starting…" : "Check"}
        </Button>
      }
    >
      {status.kind === "ok" || status.kind === "failed" ? (
        <p
          role={status.kind === "failed" ? "alert" : undefined}
          className={cn(
            "pt-2 text-sm",
            status.kind === "ok" ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {status.text}
        </p>
      ) : null}
    </SettingsRow>
  )
}
