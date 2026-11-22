import { useMutation } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { type FormEvent, useId, useState } from "react"

import { api } from "@/shared/api/api-client"
import { forgetSession } from "@/shared/auth/session"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

/** Older accounts can have their sign-in email in the name field. */
export function greetingName(value: string): string {
  const name = value.trim()

  return name.includes("@") ? "" : name
}

/** Saves the name Vex shows on the account and uses in greetings. */
export function AccountNameForm({
  initialName,
  onSaved,
}: {
  initialName: string
  onSaved?: () => void
}) {
  const router = useRouter()
  const fieldId = useId()
  const [name, setName] = useState(initialName)
  const save = useMutation({
    mutationFn: async (name: string) => {
      const response = await api.v1.account.name.$patch({ json: { name } })

      if (!response.ok) throw new Error("Could not save your name. Try again.")
    },
    onSuccess: async () => {
      forgetSession()
      await router.invalidate()
      onSaved?.()
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!save.isPending && greetingName(name)) save.mutate(name.trim())
  }

  return (
    <form onSubmit={submit} className="grid gap-2 text-left">
      <Label htmlFor={fieldId}>Display name</Label>
      <div className="flex gap-2">
        <Input
          id={fieldId}
          className="min-w-0 text-base sm:text-md"
          name="name"
          autoComplete="name"
          value={name}
          maxLength={80}
          required
          readOnly={save.isPending}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <Button type="submit" disabled={save.isPending || !greetingName(name)}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      {save.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not save your name. Try again.
        </p>
      ) : null}
    </form>
  )
}
