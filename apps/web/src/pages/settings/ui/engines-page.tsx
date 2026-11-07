import type { LoginPrompt } from "@kriyabot/engines/cli-login"
import type { ApiKeyProvider, LoginEngineId } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { cn } from "cn"
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react"
import { type FormEvent, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"
import { Input } from "@/shared/ui/input"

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

/** One subscription engine whose sign-in Kriyabot drives. Data: add an engine by adding a row. */
interface EngineCard {
  engineId: LoginEngineId
  name: string
  mark: string
  description: string
  plan: string
  provider: ApiKeyProvider
}

const ENGINE_CARDS: readonly EngineCard[] = [
  {
    engineId: "claude-code",
    name: "Claude Code",
    mark: "Cc",
    description: "Anthropic's coding agent on your Claude Pro or Max plan.",
    plan: "Claude",
    provider: "claude-auth",
  },
  {
    engineId: "codex",
    name: "Codex",
    mark: "Cx",
    description: "OpenAI's coding agent on your ChatGPT plan.",
    plan: "ChatGPT",
    provider: "codex-auth",
  },
]

const POLL_MS = 3000

/** Subscription engines: sign in to each CLI inside the user's sandbox, and check the sandbox. */
export function EnginesPage() {
  return (
    <>
      <SettingsHeader
        title="Engines"
        description="Run bots on your own subscriptions. Each engine's CLI runs in your private sandbox and signs in with its vendor's own login; Kriyabot never sees your password."
      />
      <div className="grid gap-6">
        {ENGINE_CARDS.map((engine) => (
          <EngineLoginCard key={engine.engineId} engine={engine} />
        ))}
        <SandboxCard />
      </div>
    </>
  )
}

function EngineLoginCard({ engine }: { engine: EngineCard }) {
  const { state, actions } = useHub()
  const [login, setLogin] = useState<Login>({ kind: "idle" })
  const signedIn = state.apiKeys?.some((key) => key.provider === engine.provider) ?? false
  const waiting = login.kind === "waiting"

  // While the user signs in, ask the hub every few seconds how it stands. For a device code this
  // is how success shows up; for a pasted code it only catches expiry.
  useEffect(() => {
    if (!waiting) return undefined

    async function poll() {
      try {
        const result = await actions.engineLoginStatus(engine.engineId)

        if (result.state === "done") setLogin({ kind: "done" })
        else if (result.state === "failed") setLogin({ kind: "failed", text: result.error })
        else if (result.state === "none") {
          setLogin({ kind: "failed", text: "The sign-in stopped; start again" })
        }
      } catch (cause) {
        setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
      }
    }

    const timer = setInterval(() => void poll(), POLL_MS)

    return () => clearInterval(timer)
  }, [waiting, actions, engine.engineId])

  async function onSignIn() {
    setLogin({ kind: "starting" })

    try {
      setLogin({ kind: "waiting", prompt: await actions.startEngineLogin(engine.engineId) })
    } catch (cause) {
      setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
    }
  }

  async function onSubmitCode(prompt: LoginPrompt, code: string) {
    setLogin({ kind: "submitting", prompt })

    try {
      const result = await actions.submitEngineLogin(engine.engineId, code)

      setLogin(
        result.state === "done"
          ? { kind: "done" }
          : {
              kind: "failed",
              text: result.state === "failed" ? result.error : "Sign-in did not finish",
            },
      )
    } catch (cause) {
      setLogin({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
    }
  }

  const active = login.kind === "waiting" || login.kind === "submitting"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg bg-foreground text-sm font-semibold text-background">
            {engine.mark}
          </span>
          {engine.name}
        </CardTitle>
        <CardDescription>{engine.description}</CardDescription>
        <CardAction>
          <Badge variant={signedIn ? "secondary" : "outline"}>
            {signedIn ? (
              <>
                <Check className="size-3" aria-hidden="true" /> Signed in
              </>
            ) : (
              "Not signed in"
            )}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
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
      </CardContent>
      {active ? null : (
        <CardFooter>
          <Button
            variant={signedIn ? "outline" : "default"}
            disabled={login.kind === "starting"}
            onClick={() => void onSignIn()}
          >
            {login.kind === "starting" ? (
              <>
                <Loader2 className="animate-spin" aria-hidden="true" /> Starting sign-in…
              </>
            ) : null}
            {login.kind !== "starting" && signedIn ? "Sign in again" : null}
            {login.kind !== "starting" && !signedIn ? `Sign in with ${engine.plan}` : null}
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

function SignInLink({ url, label }: { url: string; label: string }) {
  return (
    <Button asChild variant="outline" size="sm" className="justify-self-start">
      <a href={url} target="_blank" rel="noreferrer">
        {label}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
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
    <ol className="grid gap-4 rounded-lg border bg-muted/40 p-4 text-sm">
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
          <Button variant="ghost" size="icon" aria-label="Copy code" onClick={() => void onCopy()}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </Button>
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
    <ol className="grid gap-4 rounded-lg border bg-muted/40 p-4 text-sm">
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

function SandboxCard() {
  const { actions } = useHub()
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

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Sandbox</CardTitle>
        <CardDescription>
          Your private container for engine CLIs. It starts on demand and sleeps after 10 idle
          minutes.
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            disabled={status.kind === "checking"}
            onClick={() => void onCheck()}
          >
            {status.kind === "checking" ? (
              <>
                <Loader2 className="animate-spin" aria-hidden="true" /> Starting…
              </>
            ) : (
              "Check"
            )}
          </Button>
        </CardAction>
      </CardHeader>
      {status.kind === "ok" || status.kind === "failed" ? (
        <CardContent>
          <p
            className={cn(
              "text-sm",
              status.kind === "ok" ? "text-muted-foreground" : "text-destructive",
            )}
          >
            {status.text}
          </p>
        </CardContent>
      ) : null}
    </Card>
  )
}
