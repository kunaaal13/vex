import type { DeviceLogin } from "@kriyabot/engines/cli-login"
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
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

import { SettingsHeader } from "./settings-layout"

type SandboxStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok"; text: string }
  | { kind: "failed"; text: string }

type Login =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; prompt: DeviceLogin }
  | { kind: "done" }
  | { kind: "failed"; text: string }

const POLL_MS = 3000

const errorText = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback

/** Subscription engines: sign in to Codex inside the user's sandbox, and check the sandbox. */
export function EnginesPage() {
  return (
    <>
      <SettingsHeader
        title="Engines"
        description="Run bots on your own subscriptions. Each engine's CLI runs in your private sandbox and signs in with its vendor's own login; Kriyabot never sees your password."
      />
      <div className="grid gap-6">
        <CodexCard />
        <SandboxCard />
      </div>
    </>
  )
}

function CodexCard() {
  const { state, actions } = useHub()
  const [login, setLogin] = useState<Login>({ kind: "idle" })
  const signedIn = state.apiKeys?.some((key) => key.provider === "codex-auth") ?? false

  // While the user signs in at the link, ask the hub every few seconds whether the CLI finished.
  useEffect(() => {
    if (login.kind !== "waiting") return undefined

    async function poll() {
      try {
        const result = await actions.engineLoginStatus("codex")

        if (result.state === "done") setLogin({ kind: "done" })
        else if (result.state === "failed") setLogin({ kind: "failed", text: result.error })
        else if (result.state === "none") {
          setLogin({ kind: "failed", text: "The sign-in stopped; start again" })
        }
      } catch (cause) {
        setLogin({ kind: "failed", text: errorText(cause, "Sign-in failed") })
      }
    }

    const timer = setInterval(() => void poll(), POLL_MS)

    return () => clearInterval(timer)
  }, [login.kind, actions])

  async function onSignIn() {
    setLogin({ kind: "starting" })

    try {
      setLogin({ kind: "waiting", prompt: await actions.startEngineLogin("codex") })
    } catch (cause) {
      setLogin({ kind: "failed", text: errorText(cause, "Sign-in failed") })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg bg-foreground text-sm font-semibold text-background">
            Cx
          </span>
          Codex
        </CardTitle>
        <CardDescription>OpenAI's coding agent on your ChatGPT plan.</CardDescription>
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
        {login.kind === "waiting" ? <DeviceCodeSteps prompt={login.prompt} /> : null}
        {login.kind === "done" ? (
          <p className="text-sm text-muted-foreground">
            Signed in. Bots on Codex will use this login.
          </p>
        ) : null}
        {login.kind === "failed" ? (
          <p className="text-sm text-destructive" role="alert">
            {login.text}
          </p>
        ) : null}
      </CardContent>
      {login.kind === "waiting" ? null : (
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
            ) : signedIn ? (
              "Sign in again"
            ) : (
              "Sign in with ChatGPT"
            )}
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

/** The device-code steps: open the vendor's page, type the code, wait. */
function DeviceCodeSteps({ prompt }: { prompt: DeviceLogin }) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    await navigator.clipboard.writeText(prompt.code)
    setCopied(true)
  }

  return (
    <ol className="grid gap-4 rounded-lg border bg-muted/40 p-4 text-sm">
      <li className="grid gap-2">
        <span className="font-medium">1. Open the sign-in page and log in to ChatGPT</span>
        <Button asChild variant="outline" size="sm" className="justify-self-start">
          <a href={prompt.url} target="_blank" rel="noreferrer">
            {prompt.url.replace(/^https:\/\//, "")}
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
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

function SandboxCard() {
  const { actions } = useHub()
  const [status, setStatus] = useState<SandboxStatus>({ kind: "idle" })

  async function onCheck() {
    setStatus({ kind: "checking" })

    try {
      const result = await actions.checkSandbox()

      setStatus({ kind: "ok", text: `Running · ${result.codex}` })
    } catch (cause) {
      setStatus({ kind: "failed", text: errorText(cause, "Sandbox failed") })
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
            className={
              status.kind === "ok" ? "text-sm text-muted-foreground" : "text-sm text-destructive"
            }
          >
            {status.text}
          </p>
        </CardContent>
      ) : null}
    </Card>
  )
}
