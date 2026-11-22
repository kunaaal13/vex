import { useQueryClient } from "@tanstack/react-query"
import type { LoginPrompt } from "@vex/core/engines/cli-login"
import type { Connection } from "@vex/core/engines/connections"
import { errorMessage } from "@vex/core/utils/errors"
import { type FormEvent, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useAbortable } from "@/shared/hooks/use-abortable"
import { useAsyncPoll } from "@/shared/hooks/use-async-poll"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { formText } from "@/shared/lib/form-data"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Check, Copy, ExternalLink, Loader2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { IconTooltip } from "@/shared/ui/tooltip"

type SignIn =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; prompt: LoginPrompt; reconnecting?: boolean }
  | { kind: "submitting"; prompt: LoginPrompt }
  | { kind: "failed"; text: string }

/** The key field's words where a credential is not called an API key. */
const CREDENTIAL_FIELDS = new Map([
  ["cloudflare-gateway", { label: "Cloudflare API token", placeholder: "Workers AI Read token" }],
  ["codex-auth", { label: "auth.json", placeholder: '{ "tokens": … }' }],
])

const POLL_MS = 3000

/**
 * The one sheet that connects a provider: a plan signs in through the provider's own site, a key
 * is pasted, and a saved connection is replaced the same way. It closes when the connection is
 * stored, so the row it came from turns into the connection it is.
 */
export function ConnectProviderDialog({
  connection,
  replacing,
  onClose,
  finalFocus,
}: {
  connection: Connection | null
  /** The row already has a credential, so the sheet's button says Replace. */
  replacing: boolean
  onClose: (outcome: "saved" | "cancelled") => void
  finalFocus: () => HTMLElement | true
}) {
  const { userId, actions } = useHubActions()
  const queryClient = useQueryClient()

  const [signIn, setSignIn] = useState<SignIn>({ kind: "idle" })
  const [pasting, setPasting] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const save = useSecretMutation({
    mutationFn: actions.setApiKey,
    successMessage: replacing ? "Key replaced" : "Key saved",
    errorMessage: "Could not save the key",
  })

  const attempts = useAbortable()

  function reset() {
    attempts.restart()
    setSignIn({ kind: "idle" })
    setPasting(false)
    setKeyError(null)
    setFormError(null)
  }

  function close() {
    if (save.isPending) return

    reset()
    onClose("cancelled")
  }

  function settled() {
    void queryClient.invalidateQueries({ queryKey: hubQueries.apiKeys(userId).queryKey })
    reset()
    onClose("saved")
  }

  /** Polls the sandbox while a sign-in runs: a device code finishes on its own. */
  async function poll(polling: AbortSignal, engineId: "codex" | "claude-code") {
    const attempt = attempts.signal()
    const stale = () => polling.aborted || attempt.aborted

    try {
      const result = await actions.engineLoginStatus(engineId)

      if (stale()) return

      if (result.state === "done") settled()
      else if (result.state === "failed") setSignIn({ kind: "failed", text: result.error })
      else if (result.state === "none") {
        setSignIn({ kind: "failed", text: "The sign-in stopped. Start again." })
      } else {
        setSignIn((current) =>
          current.kind === "waiting" && current.reconnecting
            ? { kind: "waiting", prompt: current.prompt }
            : current,
        )
      }
    } catch {
      if (stale()) return

      setSignIn((current) => {
        if (current.kind !== "waiting") return current

        if (current.prompt.expiresAt <= Date.now()) {
          return { kind: "failed", text: "The sign-in expired. Start again." }
        }

        return current.reconnecting ? current : { ...current, reconnecting: true }
      })
    }
  }

  const waiting = signIn.kind === "waiting"
  const engineId = connection?.kind === "credential" ? connection.signIn : null

  useAsyncPoll(
    (polling) => (engineId ? poll(polling, engineId) : Promise.resolve()),
    waiting ? POLL_MS : null,
  )

  async function onSignIn() {
    if (!engineId) return

    const attempt = attempts.restart()

    setSignIn({ kind: "starting" })

    try {
      const prompt = await actions.startEngineLogin(engineId)

      if (!attempt.aborted) setSignIn({ kind: "waiting", prompt })
    } catch (cause) {
      if (!attempt.aborted) {
        setSignIn({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
      }
    }
  }

  async function onSubmitCode(prompt: LoginPrompt, code: string) {
    if (!engineId) return

    const attempt = attempts.restart()

    setSignIn({ kind: "submitting", prompt })

    try {
      const result = await actions.submitEngineLogin(engineId, code)

      if (attempt.aborted) return

      if (result.state === "done") settled()
      else {
        setSignIn({
          kind: "failed",
          text: result.state === "failed" ? result.error : "The sign-in did not finish",
        })
      }
    } catch (cause) {
      if (!attempt.aborted) {
        setSignIn({ kind: "failed", text: errorMessage(cause, "Sign-in failed") })
      }
    }
  }

  async function onSaveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!connection || connection.kind === "declared") return

    const form = new FormData(event.currentTarget)
    const { provider } = connection

    try {
      if (provider === "cloudflare-gateway") {
        await save.submit({
          provider,
          key: formText(form, "key"),
          accountId: formText(form, "accountId"),
          gatewayId: formText(form, "gatewayId"),
          model: formText(form, "model"),
        })
      } else {
        await save.submit({ provider, key: formText(form, "key") })
      }

      settled()
    } catch (cause) {
      // The toast reports it too; the field keeps its value for another try.
      setFormError(errorMessage(cause, "Could not save the key"))
    }
  }

  const row = connection && connection.kind !== "declared" ? connection : null
  const planSignIn = row?.kind === "credential" ? row.signIn : null
  const field = row ? CREDENTIAL_FIELDS.get(row.provider) : undefined
  const signInBusy = signIn.kind === "starting" || signIn.kind === "submitting"
  const planName = engineId === "codex" ? "ChatGPT" : row?.label

  return (
    <Dialog open={connection !== null} onOpenChange={(open) => (open ? null : close())}>
      <DialogContent finalFocus={finalFocus}>
        {row ? (
          <>
            <DialogHeader>
              <DialogTitle>{row.label}</DialogTitle>
              <DialogDescription id="connect-hint">{row.hint}</DialogDescription>
            </DialogHeader>

            {planSignIn && !pasting ? (
              <div className="grid gap-4">
                {signIn.kind === "failed" ? (
                  <p role="alert" className="text-xs text-destructive">
                    {signIn.text}
                  </p>
                ) : null}
                {signIn.kind === "idle" || signIn.kind === "failed" ? (
                  <>
                    <Button onClick={() => void onSignIn()}>
                      {signIn.kind === "failed" ? "Try sign-in again" : `Sign in with ${planName}`}
                    </Button>
                    <button
                      type="button"
                      className="-mx-2 min-h-11 justify-self-start rounded-md px-2 text-start text-md text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:focus-ring"
                      onClick={() => setPasting(true)}
                    >
                      Or paste a token instead
                    </button>
                  </>
                ) : null}
                {signInBusy ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="animate-spin" aria-hidden="true" />
                    Opening the sign-in…
                  </p>
                ) : null}
                {signIn.kind === "waiting" && signIn.reconnecting ? (
                  <output className="text-sm text-muted-foreground">
                    Could not check sign-in yet. Trying again…
                  </output>
                ) : null}
                {signIn.kind === "waiting" && signIn.prompt.kind === "device" ? (
                  <DeviceCodeSteps prompt={signIn.prompt} />
                ) : null}
                {signIn.kind === "waiting" && signIn.prompt.kind === "paste" ? (
                  <PasteCodeSteps
                    prompt={signIn.prompt}
                    label={row.label}
                    onSubmit={(code) => void onSubmitCode(signIn.prompt, code)}
                  />
                ) : null}
              </div>
            ) : (
              <form className="grid gap-4" onSubmit={(event) => void onSaveKey(event)}>
                {row.provider === "cloudflare-gateway" ? (
                  <>
                    <div className="grid gap-2">
                      <Label htmlFor="gateway-account">Account ID</Label>
                      <Input
                        id="gateway-account"
                        name="accountId"
                        required
                        readOnly={save.isPending}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="gateway-id">Gateway ID</Label>
                      <Input id="gateway-id" name="gatewayId" required readOnly={save.isPending} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="gateway-model">Model id</Label>
                      <Input
                        id="gateway-model"
                        name="model"
                        placeholder="openai/gpt-4.1-mini"
                        required
                        readOnly={save.isPending}
                      />
                    </div>
                  </>
                ) : null}
                <div className="grid gap-2">
                  <Label htmlFor="connect-key">{field?.label ?? "API key"}</Label>
                  {engineId === "codex" ? (
                    <p id="connect-key-source" className="text-xs text-muted-foreground">
                      Copy the contents of <code>~/.codex/auth.json</code> after signing in to
                      Codex.
                    </p>
                  ) : null}
                  <Input
                    id="connect-key"
                    name="key"
                    type="password"
                    autoComplete="off"
                    placeholder={field?.placeholder ?? "API key"}
                    minLength={8}
                    required
                    readOnly={save.isPending}
                    aria-describedby={[
                      "connect-hint",
                      engineId === "codex" ? "connect-key-source" : null,
                      keyError ? "connect-key-error" : null,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    aria-invalid={keyError ? true : undefined}
                    onChange={() => {
                      setKeyError(null)
                      setFormError(null)
                    }}
                    onBlur={(event) => {
                      const value = event.currentTarget.value.length

                      setKeyError(value > 0 && value < 8 ? "Enter at least 8 characters." : null)
                    }}
                  />
                  {keyError ? (
                    <p id="connect-key-error" role="alert" className="text-xs text-destructive">
                      {keyError}
                    </p>
                  ) : null}
                </div>
                {formError ? (
                  <p role="alert" className="text-xs text-destructive">
                    {formError}
                  </p>
                ) : null}
                <DialogFooter>
                  {planSignIn ? (
                    <Button type="button" variant="ghost" onClick={() => setPasting(false)}>
                      Back
                    </Button>
                  ) : null}
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending ? "Saving…" : replacing ? "Replace key" : "Connect"}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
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

/** Device code: open the vendor's page, type the code shown here, wait. */
function DeviceCodeSteps({ prompt }: { prompt: LoginPrompt }) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    await navigator.clipboard.writeText(prompt.code ?? "")
    setCopied(true)
  }

  return (
    <ol className="grid gap-4 divide-y divide-border text-sm [&>li:not(:first-child)]:pt-4">
      <li className="grid gap-2">
        <span className="font-medium">Open the sign-in page and log in</span>
        <SignInLink url={prompt.url} label={prompt.url.replace(/^https:\/\//, "")} />
      </li>
      <li className="grid gap-2">
        <span className="font-medium">Enter this one-time code</span>
        <span className="flex items-center gap-2">
          <code className="rounded-md border bg-background px-3 py-1.5 font-mono text-lg tracking-[0.3em] tabular-nums">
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
        Waiting for you to finish. The code expires in 15 minutes.
      </li>
      <li className="text-xs text-muted-foreground">
        If ChatGPT asks you to enable device code sign-in, turn it on in{" "}
        <a
          className={QUIET_LINK}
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

/** Pasted code (Claude): approve on the vendor's page, then bring back the code it shows. */
function PasteCodeSteps({
  prompt,
  label,
  onSubmit,
}: {
  prompt: LoginPrompt
  label: string
  onSubmit: (code: string) => void
}) {
  function onForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    onSubmit(formText(new FormData(event.currentTarget), "code"))
  }

  return (
    <ol className="grid gap-4 divide-y divide-border text-sm [&>li:not(:first-child)]:pt-4">
      <li className="grid gap-2">
        <span className="font-medium">Approve on the sign-in page</span>
        <SignInLink url={prompt.url} label={`Open ${label} sign-in`} />
      </li>
      <li className="grid gap-2">
        <span className="font-medium">Paste the code that page shows you</span>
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
          <Button type="submit">Finish</Button>
        </form>
        <span className="text-xs text-muted-foreground">
          A one-time code finishes the sign-in. It is not your password.
        </span>
      </li>
    </ol>
  )
}
