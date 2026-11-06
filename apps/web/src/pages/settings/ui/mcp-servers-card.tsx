import { type FormEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

/** Basic MCP server management: connect by URL, sign in when the server asks, remove. */
export function McpServersCard() {
  const { state, actions } = useHub()
  const [error, setError] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)

  async function onConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const bearerToken = formText(form, "token")

    setConnecting(true)
    setError(null)

    try {
      const server = await actions.connectMcpServer({
        name: formText(form, "name"),
        url: formText(form, "url"),
        ...(bearerToken ? { bearerToken } : {}),
      })

      formElement.reset()

      if (server.authUrl) window.location.assign(server.authUrl)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect")
    } finally {
      setConnecting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP servers</CardTitle>
        <CardDescription>
          Connect once here, then turn each server on for the bots that should use it.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <ul className="grid gap-2">
          {state.mcpServers?.length === 0 ? (
            <li className="text-sm text-muted-foreground">No servers yet.</li>
          ) : null}
          {state.mcpServers?.map((server) => (
            <li key={server.id} className="grid gap-1 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{server.name}</span>
                <span className="flex items-center gap-2">
                  <Badge variant={server.state === "ready" ? "secondary" : "outline"}>
                    {server.state} · {server.toolCount} tools
                  </Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void actions.disconnectMcpServer(server.id)}
                  >
                    Remove
                  </Button>
                </span>
              </div>
              <code className="truncate text-xs text-muted-foreground">{server.url}</code>
              {server.authUrl ? (
                <a className="text-xs underline underline-offset-4" href={server.authUrl}>
                  Sign in to finish connecting
                </a>
              ) : null}
              {server.error ? <p className="text-xs text-destructive">{server.error}</p> : null}
            </li>
          ))}
        </ul>

        <form className="grid gap-4" onSubmit={(event) => void onConnect(event)}>
          <div className="grid gap-2">
            <Label htmlFor="mcp-name">Name</Label>
            <Input id="mcp-name" name="name" placeholder="cloudflare-docs" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mcp-url">URL</Label>
            <Input
              id="mcp-url"
              name="url"
              type="url"
              placeholder="https://docs.mcp.cloudflare.com/mcp"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mcp-token">Bearer token (optional)</Label>
            <Input id="mcp-token" name="token" type="password" autoComplete="off" />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" disabled={connecting}>
            {connecting ? "Connecting…" : "Connect server"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
