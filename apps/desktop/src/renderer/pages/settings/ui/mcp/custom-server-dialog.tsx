import { ComposioConnectKey, ConnectMcpServerInput } from "@vex/core/connectors/mcp/schema"
import type { z } from "zod"

import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

/** What the custom-server dialog opens with: blank, or a directory entry that needs a token. */
export type CustomDraft = { name: string; url: string; tokenHint?: string; composio?: true } | null

/** Connects any remote MCP server by URL, with an optional bearer token. */
export function CustomServerDialog({
  draft,
  onClose,
  onConnect,
}: {
  draft: CustomDraft
  onClose: () => void
  onConnect: (input: ConnectMcpServerInput) => Promise<void>
}) {
  // The token travels in the submitted values, never as a retained mutation variable.
  const connection = useSecretMutation({
    mutationFn: onConnect,
    onSuccess: onClose,
    loadingMessage: "Connecting…",
    successMessage: "Connection requested",
    errorMessage: "Could not connect",
  })

  const form = useAppForm({
    defaultValues: { name: draft?.name ?? "", url: draft?.url ?? "", token: "" },
    onSubmit: async ({ value: { name, url, token }, formApi }) => {
      const input: z.input<typeof ConnectMcpServerInput> = { name, url }
      const key = token.trim()

      // The schema trims the token, so a whitespace-only one is no token at all.
      if (draft?.composio) input.composioConnectKey = key
      else if (key) input.bearerToken = key

      await connection.submit(ConnectMcpServerInput.parse(input))
      formApi.reset()
    },
  })

  const connecting = connection.isPending
  const composio = draft?.composio

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {composio
              ? "Composio Connect"
              : draft?.name
                ? `Connect ${draft.name}`
                : "Custom connector"}
          </DialogTitle>
          <DialogDescription>
            {composio
              ? "Sign in to your workspace or paste a key from Sessions & API Key."
              : "Any remote MCP server over streamable HTTP. Leave the token empty for servers that sign you in themselves."}
          </DialogDescription>
        </DialogHeader>
        <form
          key={draft ? `${draft.name}:${draft.url}` : "closed"}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          {!composio ? (
            <>
              <form.AppField
                name="name"
                validators={{
                  onBlur: ConnectMcpServerInput.shape.name,
                  onSubmit: ConnectMcpServerInput.shape.name,
                }}
              >
                {(field) => (
                  <field.TextField
                    label="Name"
                    placeholder="my-server"
                    required
                    readOnly={connecting}
                  />
                )}
              </form.AppField>
              <form.AppField
                name="url"
                validators={{
                  onBlur: ConnectMcpServerInput.shape.url,
                  onSubmit: ConnectMcpServerInput.shape.url,
                }}
              >
                {(field) => (
                  <field.TextField
                    label="URL"
                    type="url"
                    placeholder="https://example.com/mcp"
                    required
                    readOnly={connecting}
                  />
                )}
              </form.AppField>
            </>
          ) : null}
          <form.AppField
            name="token"
            validators={{
              // Only a server that needs a token demands one; a blank stays valid elsewhere.
              onSubmit: ({ value }) => {
                if (composio) return ComposioConnectKey.safeParse(value).error?.issues[0]?.message

                if (!draft?.tokenHint || value.trim()) return undefined

                return "Add the token this server needs"
              },
            }}
          >
            {(field) => (
              <field.TextField
                label={
                  composio
                    ? "Composio Connect key"
                    : draft?.tokenHint
                      ? "Bearer token"
                      : "Bearer token (optional)"
                }
                type="password"
                autoComplete="off"
                required={Boolean(composio || draft?.tokenHint)}
                readOnly={connecting}
              />
            )}
          </form.AppField>
          {draft?.tokenHint ? (
            <p className="text-xs text-muted-foreground">{draft.tokenHint}</p>
          ) : null}
          <DialogFooter>
            {composio ? (
              <Button
                type="button"
                disabled={connecting}
                onClick={() =>
                  void connection.submit({ name: draft.name, url: draft.url }).catch(() => {})
                }
              >
                Sign in with Composio
              </Button>
            ) : null}
            <Button type="submit" variant={composio ? "outline" : "default"} disabled={connecting}>
              {connecting ? "Connecting…" : composio ? "Use key" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
