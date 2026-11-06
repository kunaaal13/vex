import type { DeviceLogin } from "@kriyabot/engines/cli-login"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"

type Status =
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

/** Basic engines panel: sign in to Codex, and is this user's sandbox up. */
export function EnginesCard() {
  const { state, actions } = useHub()
  const [status, setStatus] = useState<Status>({ kind: "idle" })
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

  async function onCheck() {
    setStatus({ kind: "checking" })

    try {
      const result = await actions.checkSandbox()

      setStatus({ kind: "ok", text: `Sandbox running · ${result.codex}` })
    } catch (cause) {
      setStatus({ kind: "failed", text: errorText(cause, "Sandbox failed") })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscription engines</CardTitle>
        <CardDescription>
          Codex runs in your own sandbox and signs in with your own ChatGPT plan.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-sm">
          Codex: {signedIn ? "signed in" : "not signed in"}
          {login.kind === "done" ? " · just now" : ""}
        </p>
        {login.kind === "waiting" ? (
          <div className="grid gap-2 rounded-lg border p-3 text-sm">
            <p>
              1. Open{" "}
              <a
                className="font-medium underline"
                href={login.prompt.url}
                target="_blank"
                rel="noreferrer"
              >
                {login.prompt.url}
              </a>{" "}
              and sign in to ChatGPT.
            </p>
            <p>
              2. Enter this code:{" "}
              <code className="rounded bg-muted px-2 py-1 font-medium tracking-widest">
                {login.prompt.code}
              </code>
            </p>
            <p className="text-muted-foreground">
              If ChatGPT asks you to enable device code sign-in, turn it on in{" "}
              <a
                className="underline"
                href="https://chatgpt.com/#settings/Security"
                target="_blank"
                rel="noreferrer"
              >
                ChatGPT Security settings
              </a>
              , then start again here.
            </p>
            <p className="text-muted-foreground">Waiting for you to finish…</p>
          </div>
        ) : (
          <Button disabled={login.kind === "starting"} onClick={() => void onSignIn()}>
            {login.kind === "starting"
              ? "Starting sign-in…"
              : signedIn
                ? "Sign in to Codex again"
                : "Sign in to Codex with ChatGPT"}
          </Button>
        )}
        {login.kind === "failed" ? <p className="text-sm text-destructive">{login.text}</p> : null}
        <Button
          variant="outline"
          disabled={status.kind === "checking"}
          onClick={() => void onCheck()}
        >
          {status.kind === "checking" ? "Starting sandbox…" : "Check sandbox"}
        </Button>
        {status.kind === "ok" ? <p className="text-sm">{status.text}</p> : null}
        {status.kind === "failed" ? (
          <p className="text-sm text-destructive">{status.text}</p>
        ) : null}
      </CardContent>
    </Card>
  )
}
