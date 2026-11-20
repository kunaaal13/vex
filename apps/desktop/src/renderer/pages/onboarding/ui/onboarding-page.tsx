import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useId, useState } from "react"

import { greetingName } from "@/features/account-name"
import { api } from "@/shared/api/api-client"
import { forgetSession, type SessionUser } from "@/shared/auth/session"
import { Button } from "@/shared/ui/button"
import { Cloud, Monitor } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { VexLockup } from "@/shared/ui/vex-lockup"

interface SetupChoice {
  status: "later" | "skipped" | "complete"
  to: "/" | "/settings/runners"
}

const DISPLAY_NAME_MAX_LENGTH = 80

/** Lets the user set a name and choose where to start, or leave setup for later. */
export function OnboardingPage({ user }: { user: SessionUser }) {
  const navigate = useNavigate()
  const nameId = useId()
  const initialName = greetingName(user.name)
  const [name, setName] = useState(initialName.length <= DISPLAY_NAME_MAX_LENGTH ? initialName : "")
  const [step, setStep] = useState(
    user.onboardingStep ?? (user.onboarding === "later" && initialName ? "computer" : "name"),
  )
  const save = useMutation({
    mutationFn: async ({ status }: SetupChoice) => {
      const response = await api.v1.account.onboarding.$patch({
        json: {
          status,
          name: status === "skipped" ? undefined : greetingName(name) || undefined,
          step: status === "later" ? step : undefined,
        },
      })

      if (!response.ok) throw new Error("Could not save setup.")
    },
    onSuccess: async (_, { to }) => {
      forgetSession()
      await navigate({ to, replace: true })
    },
  })

  const invalidName = name.trim().length > 0 && !greetingName(name)

  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!invalidName) setStep("computer")
  }

  return (
    <main className="flex min-h-0 flex-1 overflow-y-auto px-5 py-10 sm:px-8 sm:py-16">
      <section className="m-auto grid w-full max-w-md gap-7" aria-labelledby="setup-title">
        <VexLockup />
        <header className="grid gap-2">
          <h1 id="setup-title" className="font-display text-3xl font-medium tracking-tight">
            {step === "name" ? "Welcome to Vex" : "Where should your bots run?"}
          </h1>
          <p className="text-md text-muted-foreground">
            {step === "name"
              ? "Set up your account before you start working with Vector."
              : "Start in the cloud or connect a computer you already use."}
          </p>
        </header>
        {step === "name" ? (
          <form onSubmit={next} className="grid gap-3">
            <Label htmlFor={nameId}>
              Display name <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id={nameId}
              name="name"
              autoComplete="name"
              value={name}
              maxLength={DISPLAY_NAME_MAX_LENGTH}
              disabled={save.isPending}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            {invalidName ? (
              <p className="text-sm text-destructive">Enter a name without an email address.</p>
            ) : null}
            <Button type="submit" disabled={save.isPending || invalidName} className="mt-2 w-full">
              Continue
            </Button>
          </form>
        ) : (
          <div className="grid gap-3">
            <Button
              disabled={save.isPending}
              onClick={() => save.mutate({ status: "complete", to: "/" })}
            >
              <Cloud aria-hidden="true" /> Start with Vex Cloud
            </Button>
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() => save.mutate({ status: "complete", to: "/settings/runners" })}
            >
              <Monitor aria-hidden="true" /> Connect a computer
            </Button>
          </div>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          {step === "computer" ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={save.isPending}
              onClick={() => setStep("name")}
            >
              Back
            </Button>
          ) : null}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={save.isPending}
              onClick={() => save.mutate({ status: "skipped", to: "/" })}
            >
              Skip setup
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={save.isPending}
              onClick={() => save.mutate({ status: "later", to: "/" })}
            >
              Finish later
            </Button>
          </div>
        </footer>
        {save.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not save setup. Try again.
          </p>
        ) : null}
      </section>
    </main>
  )
}
