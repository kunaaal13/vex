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
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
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
  const nameErrorId = useId()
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
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody width="form" className="grid gap-7">
        <VexLockup className="justify-self-center" />
        <PageHeader
          align="center"
          size="hero"
          spaceAfter="none"
          title={step === "name" ? "Welcome to Vex" : "Where should your bots run?"}
          description={
            step === "name"
              ? "Set up your account before you start working with Vector."
              : "Start on a Vex cloud computer, or connect a computer you already use."
          }
        />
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
              aria-invalid={invalidName || undefined}
              aria-describedby={invalidName ? nameErrorId : undefined}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            {invalidName ? (
              <p id={nameErrorId} className="text-sm text-destructive">
                Enter a name without an email address.
              </p>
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
              <Cloud aria-hidden="true" /> Start with a Vex cloud computer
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
            Could not save setup. Check your connection, then choose again.
          </p>
        ) : null}
      </PageBody>
    </main>
  )
}
