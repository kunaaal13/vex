import { ConnectMcpServerInput } from "@kriyabot/protocol/hub-socket"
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
export type CustomDraft = { name: string; url: string; tokenHint?: string } | null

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
    loadingMessage: "Connecting server…",
    successMessage: "Connection requested",
    errorMessage: "Could not connect server",
  })

  const form = useAppForm({
    defaultValues: { name: draft?.name ?? "", url: draft?.url ?? "", token: "" },
    onSubmit: async ({ value: { name, url, token }, formApi }) => {
      const input: z.input<typeof ConnectMcpServerInput> = { name, url }

      if (token) input.bearerToken = token

      await connection.submit(ConnectMcpServerInput.parse(input))
      formApi.reset()
    },
  })

  const connecting = connection.isPending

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
          <DialogTitle>{draft?.name ? `Connect ${draft.name}` : "Custom MCP server"}</DialogTitle>
          <DialogDescription>
            Any remote MCP server over streamable HTTP. Leave the token empty for servers that sign
            you in themselves.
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
          <form.AppField
            name="name"
            validators={{
              onBlur: ConnectMcpServerInput.shape.name,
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
          <form.AppField name="url" validators={{ onBlur: ConnectMcpServerInput.shape.url }}>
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
          <form.AppField name="token">
            {(field) => (
              <field.TextField
                label={draft?.tokenHint ? "Bearer token" : "Bearer token (optional)"}
                type="password"
                autoComplete="off"
                required={Boolean(draft?.tokenHint)}
                readOnly={connecting}
              />
            )}
          </form.AppField>
          {draft?.tokenHint ? (
            <p className="text-xs text-muted-foreground">{draft.tokenHint}</p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={connecting}>
              {connecting ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
