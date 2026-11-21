import { Link } from "@tanstack/react-router"
import type { ApprovalCard } from "@vex/core/chat/cards"
import type { AnswerInput } from "@vex/core/rules/schema"
import {
  type ProvideSecretInput,
  SECRET_MIN_LENGTH,
  SecretRequest,
  type SecretSummary,
  SecretValue,
} from "@vex/core/vault/schema"
import { cn } from "cn"

import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { haptic } from "@/shared/lib/haptics"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { KeyRound } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"

const CLOSED_TEXT: Record<Exclude<ApprovalCard["state"], "open">, string> = {
  allowed: "Saved",
  denied: "Declined",
  expired: "Expired",
}

/** Sends a value from a secret card to the bot's vault; omitted where the card cannot be answered. */
export type ProvideSecret = (input: ProvideSecretInput) => Promise<SecretSummary>

/**
 * A `request_secret` card: the bot waits while the user types an API key into a password field.
 * The value goes to `provideSecret` only; the chat afterwards shows that it was saved, never what.
 * `botId` links the note about replacing it to that bot's keys.
 */
export function SecretCardView({
  card,
  onAnswer,
  provideSecret,
  botId,
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
  provideSecret?: ProvideSecret | undefined
  botId?: number | undefined
}) {
  // The value travels in the submitted form values, never as a retained mutation variable.
  const save = useSecretMutation({
    mutationFn: (value: string) =>
      provideSecret
        ? provideSecret({ cardId: card.id, value })
        : Promise.reject(new Error("Open this bot's chat to enter it")),
    errorMessage: "Could not save the secret",
  })

  const form = useAppForm({
    defaultValues: { value: "" },
    onSubmit: async ({ value, formApi }) => {
      haptic()
      await save.submit(value.value)
      formApi.reset({ value: "" })
    },
  })

  const request = SecretRequest.safeParse(card.input)
  const name = request.success ? request.data.name : "a secret"
  const open = card.state === "open"
  const saving = save.isPending

  return (
    <div className="ml-10">
      <div
        className={cn(
          "grid max-w-xl gap-2.5 rounded-xl border p-3",
          open ? "border-warning-edge bg-warning-tint" : "border-border",
        )}
      >
        <p className="flex items-center gap-2 text-sm">
          <KeyRound
            className={cn("size-4 shrink-0", open ? "text-warning-text" : "text-muted-foreground")}
            aria-hidden="true"
          />
          <span className="min-w-0">
            Needs <span className="font-medium">{name}</span>
          </span>
        </p>
        <p className="text-sm whitespace-pre-wrap">{card.detail}</p>
        {open && provideSecret ? (
          <form
            className="grid gap-2.5"
            onSubmit={(event) => {
              event.preventDefault()
              void form.handleSubmit().catch(() => undefined)
            }}
          >
            <form.AppField name="value" validators={{ onBlur: SecretValue }}>
              {(field) => (
                <field.TextField
                  label="Value"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  minLength={SECRET_MIN_LENGTH}
                  required
                  readOnly={saving}
                />
              )}
            </form.AppField>
            <p className="text-xs text-muted-foreground">
              Encrypted for your account and sent only to that address. The bot never sees it;
              replace or delete it in{" "}
              {botId === undefined ? (
                "the bot's settings"
              ) : (
                <Link to="/bots/$botId/settings/tools" params={{ botId }} className={QUIET_LINK}>
                  the bot's keys
                </Link>
              )}
              .
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  haptic()
                  onAnswer({ cardId: card.id, decision: "deny" })
                }}
              >
                Don't give it
              </Button>
            </div>
          </form>
        ) : null}
        {open && !provideSecret ? (
          <p className="text-xs text-muted-foreground">Open this bot's own chat to enter it.</p>
        ) : null}
        {card.state === "open" ? null : (
          <Badge variant={card.state === "allowed" ? "secondary" : "outline"}>
            {CLOSED_TEXT[card.state]}
          </Badge>
        )}
      </div>
    </div>
  )
}
