import { ComposioConnectKey, ConnectMcpServerInput } from "@vex/core/connectors/mcp/schema"
import { useRef } from "react"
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

/** The initial values for a custom connector or a workspace with two sign-in options. */
export type CustomDraft = {
  name: string
  url: string
  tokenHint?: string
  workspace?: keyof typeof WORKSPACE_SIGN_IN
} | null

const WORKSPACE_SIGN_IN = {
  composio: {
    title: "Composio Connect",
    signIn: "Sign in with Composio",
    instruction: "Sign in to your workspace or paste a key from Sessions & API Key.",
    keyLabel: "Composio Connect key",
  },
  executor: {
    title: "Executor",
    signIn: "Sign in with Executor",
    instruction: "Sign in to your workspace or paste a token limited to one organization.",
    keyLabel: "Executor organization token",
  },
  treg: {
    title: "Treg",
    signIn: "Sign in with Treg",
    instruction: "Choose a team or paste its token. Calls use that team’s credits.",
    keyLabel: "Treg team token",
  },
}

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
  const tokenInput = useRef<HTMLInputElement>(null)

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
      if (draft?.workspace === "composio") input.composioConnectKey = key
      else if (key) input.bearerToken = key

      try {
        await connection.submit(ConnectMcpServerInput.parse(input))
      } catch (cause) {
        if (key && document.activeElement === document.body) tokenInput.current?.focus()

        throw cause
      }

      formApi.reset()
    },
  })

  const connecting = connection.isPending
  const workspace = draft?.workspace ? WORKSPACE_SIGN_IN[draft.workspace] : null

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
            {workspace?.title ?? (draft?.name ? `Connect ${draft.name}` : "Custom connector")}
          </DialogTitle>
          <DialogDescription>
            {workspace?.instruction ??
              "Any remote MCP server over streamable HTTP. Leave the token empty for servers that sign you in themselves."}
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
          {!workspace ? (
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
                if (draft?.workspace === "composio") {
                  return ComposioConnectKey.safeParse(value).error?.issues[0]?.message
                }

                if ((!workspace && !draft?.tokenHint) || value.trim()) return undefined

                return "Add the token this server needs"
              },
            }}
          >
            {(field) => (
              <field.TextField
                label={
                  workspace?.keyLabel ??
                  (draft?.tokenHint ? "Bearer token" : "Bearer token (optional)")
                }
                ref={tokenInput}
                type="password"
                autoComplete="off"
                required={Boolean(workspace || draft?.tokenHint)}
                readOnly={connecting}
              />
            )}
          </form.AppField>
          {draft?.tokenHint ? (
            <p className="text-xs text-muted-foreground">{draft.tokenHint}</p>
          ) : null}
          <DialogFooter>
            {draft && workspace ? (
              <Button
                type="button"
                disabled={connecting}
                onClick={() =>
                  void connection.submit({ name: draft.name, url: draft.url }).catch(() => {})
                }
              >
                {workspace.signIn}
              </Button>
            ) : null}
            <Button type="submit" variant={workspace ? "outline" : "default"} disabled={connecting}>
              {connecting ? "Connecting…" : workspace ? "Use key" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
