import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"

import { discardAccountCache } from "@/shared/api/account-cache"
import { BotConnectionProvider } from "@/shared/api/bot-connection"

import type { ChangesPatchLoader } from "./use-changes-patch"

Object.assign(globalThis, { customElements: window.customElements })

const { useChangesPatch } = await import("./use-changes-patch")

const clients: QueryClient[] = []

afterEach(() => {
  cleanup()

  for (const client of clients.splice(0)) client.clear()
})

function patch(name: string) {
  return `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`
}

function Probe({ load }: { load: ChangesPatchLoader }) {
  const result = useChangesPatch(7, 42, "turn", load)

  return <div>{result.files.map((file) => file.name).join(",")}</div>
}

test("switching accounts with matching bot and sequence IDs never reuses the previous account's patch", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  clients.push(client)

  const tree = (userId: string) => (
    <QueryClientProvider client={client}>
      <BotConnectionProvider key={userId} userId={userId}>
        <Probe load={async () => ({ patch: patch(`${userId}.txt`), chatPatch: "" })} />
      </BotConnectionProvider>
    </QueryClientProvider>
  )

  const view = render(tree("alice"))

  await screen.findByText("alice.txt")
  view.rerender(tree("bob"))
  expect(screen.queryByText("alice.txt")).toBeNull()
  await screen.findByText("bob.txt")

  discardAccountCache(client, "alice")
  await waitFor(() => expect(screen.queryByText("bob.txt")).not.toBeNull())
  expect(client.getQueryCache().getAll()).toHaveLength(1)
})
