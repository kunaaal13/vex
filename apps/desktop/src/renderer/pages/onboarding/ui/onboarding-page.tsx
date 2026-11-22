import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useId, useState } from "react"

import { greetingName } from "@/features/account-name"
import { api } from "@/shared/api/api-client"
import { forgetSession, type SessionUser } from "@/shared/auth/session"
import { Button } from "@/shared/ui/button"
import { ChevronDown } from "@/shared/ui/icons"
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

/** Starts Vector from the welcome screen, with other setup choices under one disclosure. */
export function OnboardingPage({ user }: { user: SessionUser }) {
  const navigate = useNavigate()
  const nameId = useId()
  const nameErrorId = useId()
  const initialName = greetingName(user.name)
  const [name, setName] = useState(initialName.length <= DISPLAY_NAME_MAX_LENGTH ? initialName : "")
  const resumeStep =
    user.onboardingStep ?? (user.onboarding === "later" && initialName ? "computer" : "name")
  const save = useMutation({
    mutationFn: async ({ status }: SetupChoice) => {
      const response = await api.v1.account.onboarding.$patch({
        json: {
          status,
          name: status === "skipped" ? undefined : greetingName(name) || undefined,
          step: status === "later" ? resumeStep : undefined,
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

  function choose(choice: SetupChoice) {
    if (!save.isPending) save.mutate(choice)
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!invalidName) choose({ status: "complete", to: "/" })
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody width="form" className="grid gap-7">
        <VexLockup className="justify-self-center" />
        <PageHeader align="center" size="hero" spaceAfter="none" title="Welcome to Vex" />
        <form className="grid gap-3" aria-busy={save.isPending || undefined} onSubmit={start}>
          <Label htmlFor={nameId}>
            Display name <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id={nameId}
            name="name"
            autoComplete="name"
            value={name}
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            readOnly={save.isPending}
            aria-invalid={invalidName || undefined}
            aria-describedby={invalidName ? nameErrorId : undefined}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          {invalidName ? (
            <p id={nameErrorId} className="text-sm text-destructive">
              Enter a name without an email address.
            </p>
          ) : null}
          <Button
            type="submit"
            disabled={invalidName}
            aria-disabled={save.isPending || undefined}
            className="mt-2 min-h-11 w-full"
          >
            Start with Vector
          </Button>
          {save.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not save setup. Try again.
            </p>
          ) : null}
          <details open={resumeStep === "computer" || undefined} className="group">
            <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md px-2 text-sm font-medium text-foreground outline-none hover:bg-hover focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
              More setup options
              <ChevronDown
                aria-hidden="true"
                className="size-4 text-muted-foreground group-open:rotate-180"
              />
            </summary>
            <div className="grid">
              <Button
                type="button"
                variant="ghost"
                aria-disabled={save.isPending || undefined}
                disabled={invalidName}
                className="min-h-11 justify-start px-2"
                onClick={() => choose({ status: "complete", to: "/settings/runners" })}
              >
                Connect a computer
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-disabled={save.isPending || undefined}
                className="min-h-11 justify-start px-2"
                onClick={() => choose({ status: "later", to: "/" })}
              >
                Finish later
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-disabled={save.isPending || undefined}
                className="min-h-11 justify-start px-2"
                onClick={() => choose({ status: "skipped", to: "/" })}
              >
                Skip setup
              </Button>
            </div>
          </details>
        </form>
      </PageBody>
    </main>
  )
}
