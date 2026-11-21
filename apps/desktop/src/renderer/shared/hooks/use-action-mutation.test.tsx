import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { SessionExpiredError } from "@vex/core/utils/failure"
import { act, type ReactNode } from "react"

import { toast, ToastViewport } from "@/shared/ui/toast"

import { useActionMutation } from "./use-action-mutation"

afterEach(() => {
  cleanup()
  toast.dismiss()
})

/** Renders `ui` under a memory router (the sign-in page is a destination) and the toast viewport. */
async function renderWithToasts(ui: () => ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({ getParentRoute: () => root, path: "/", component: ui })
  const signIn = createRoute({
    getParentRoute: () => root,
    path: "/sign-in",
    component: () => <p>Sign in</p>,
  })

  const router = createRouter({
    routeTree: root.addChildren([page, signIn]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })

  await router.load()

  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <ToastViewport />
    </QueryClientProvider>,
  )

  return { ...view, router, client }
}

/** A page with one write on it, so a test can fail that action and read what the toast says. */
function SaveButton({ title, mutationFn }: { title: string; mutationFn: () => Promise<void> }) {
  const mutation = useActionMutation({ mutationFn, errorMessage: title })

  return (
    <button type="button" onClick={() => mutation.mutate()}>
      Save
    </button>
  )
}

const SAVE_KEY = ["fixture", "settings"] as const

async function startOptimisticSave(initial: string | null = "original") {
  const pending = Promise.withResolvers<void>()

  function OptimisticSaveButton() {
    const mutation = useActionMutation({
      mutationFn: () => pending.promise,
      optimistic: { queryKey: SAVE_KEY, update: () => ({ name: "pending" }) },
      errorMessage: "Could not save settings",
    })

    return (
      <button type="button" onClick={() => mutation.mutate()}>
        {mutation.isError ? "Failed" : "Save"}
      </button>
    )
  }

  const { client } = await renderWithToasts(OptimisticSaveButton)

  if (initial !== null) client.setQueryData(SAVE_KEY, { name: initial })

  await act(async () => screen.getByRole("button", { name: "Save" }).click())
  expect(client.getQueryData(SAVE_KEY)).toEqual({ name: "pending" })

  return {
    client,
    fail: async () => {
      await act(async () => pending.reject(new Error("Write failed")))
      await screen.findByRole("button", { name: "Failed" })
    },
  }
}

test("a failed optimistic write restores the prior data when nothing superseded it", async () => {
  const { client, fail } = await startOptimisticSave()

  await fail()
  expect(client.getQueryData(SAVE_KEY)).toEqual({ name: "original" })
})

test("a late failure keeps newer data and only marks its exact query stale", async () => {
  const { client, fail } = await startOptimisticSave()
  const nestedKey = [...SAVE_KEY, "other"]

  client.setQueryData(SAVE_KEY, { name: "newer" })
  client.setQueryData(nestedKey, { name: "other" })

  await fail()
  expect(client.getQueryData(SAVE_KEY)).toEqual({ name: "newer" })
  expect(client.getQueryState(SAVE_KEY)?.isInvalidated).toBe(true)
  expect(client.getQueryState(nestedKey)?.isInvalidated).toBe(false)
})

test("a structurally equal refetch still supersedes an optimistic write", async () => {
  const { client, fail } = await startOptimisticSave()
  const optimistic = client.getQueryData(SAVE_KEY)

  await client.fetchQuery({ queryKey: SAVE_KEY, queryFn: async () => ({ name: "pending" }) })
  expect(client.getQueryData(SAVE_KEY)).toBe(optimistic)

  await fail()
  expect(client.getQueryData(SAVE_KEY)).toBe(optimistic)
})

test("a late failure cannot restore data into a replacement query with the same revision", async () => {
  const { client, fail } = await startOptimisticSave()
  const revision = client.getQueryState(SAVE_KEY)?.dataUpdateCount

  client.removeQueries({ queryKey: SAVE_KEY, exact: true })
  client.setQueryData(SAVE_KEY, { name: "replacement" })
  client.setQueryData(SAVE_KEY, { name: "newer replacement" })
  expect(client.getQueryState(SAVE_KEY)?.dataUpdateCount).toBe(revision)

  await fail()
  expect(client.getQueryData(SAVE_KEY)).toEqual({ name: "newer replacement" })
})

test("a failed optimistic write clears data that did not exist before it", async () => {
  const { client, fail } = await startOptimisticSave(null)

  await fail()
  expect(client.getQueryData(SAVE_KEY)).toBeUndefined()
})

for (const first of ["First", "Second"] as const) {
  test(`overlapping optimistic failures restore the confirmed data when ${first} fails first`, async () => {
    const pending = { First: Promise.withResolvers<void>(), Second: Promise.withResolvers<void>() }

    function Edit({ name }: { name: keyof typeof pending }) {
      const mutation = useActionMutation({
        mutationFn: () => pending[name].promise,
        optimistic: { queryKey: SAVE_KEY, update: () => ({ name }) },
        errorMessage: "Could not save settings",
      })

      return (
        <button type="button" onClick={() => mutation.mutate()}>
          {mutation.isError ? `${name} failed` : name}
        </button>
      )
    }

    const { client } = await renderWithToasts(() => (
      <>
        <Edit name="First" />
        <Edit name="Second" />
      </>
    ))

    client.setQueryData(SAVE_KEY, { name: "confirmed" })

    for (const name of ["First", "Second"]) {
      await act(async () => screen.getByRole("button", { name }).click())
      expect(client.getQueryData(SAVE_KEY)).toEqual({ name })
    }

    await act(async () => pending[first].reject(new Error("Write failed")))
    await screen.findByRole("button", { name: `${first} failed` })

    const second = first === "First" ? "Second" : "First"

    await act(async () => pending[second].reject(new Error("Write failed")))
    await screen.findByRole("button", { name: `${second} failed` })
    expect(client.getQueryData(SAVE_KEY)).toEqual({ name: "confirmed" })
  })
}

/** A write that fails with a database driver's own words. */
const failWithDriverText = async () => {
  throw new Error("D1_ERROR: UNIQUE constraint failed: bots.name")
}

/** A write that fails because the session ended on a chat page. */
const failWithEndedSession = async () => {
  throw new SessionExpiredError("/bots/1?thread=2")
}

test("a failed fetch warns the write may already have happened", async () => {
  let calls = 0

  const mutationFn = async () => {
    calls += 1

    throw new Error("fetch failed")
  }

  await renderWithToasts(() => (
    <SaveButton title="Could not save the routine" mutationFn={mutationFn} />
  ))

  await act(async () => screen.getByRole("button").click())

  await screen.findByText(
    "The connection to Vex dropped, so this may not have gone through. Check first.",
  )
  expect(screen.getByText("Could not save the routine")).toBeDefined()
  expect(screen.queryByText("Try again")).toBeNull()
  expect(calls).toBe(1)
})

test("a failure Vex cannot explain keeps the caller's sentence and drops the driver text", async () => {
  await renderWithToasts(() => (
    <SaveButton title="Could not rename the bot" mutationFn={failWithDriverText} />
  ))

  await act(async () => screen.getByRole("button").click())

  await screen.findByText("Could not rename the bot")
  expect(screen.queryByText(/D1_ERROR/)).toBeNull()
  expect(screen.queryByText("Try again")).toBeNull()
})

test("an ended session carries the failed write's page to sign-in", async () => {
  const { router } = await renderWithToasts(() => (
    <SaveButton title="Could not save the project" mutationFn={failWithEndedSession} />
  ))

  await act(async () => screen.getByRole("button").click())

  await screen.findByText("Your session ended. Sign in again to continue.")
  expect(screen.getByText("Sign in")).toBeDefined()
  expect(screen.queryByText("Try again")).toBeNull()

  await act(async () => screen.getByText("Sign in").click())

  await waitFor(() =>
    expect(router.state.location.search).toEqual({ redirect: "/bots/1?thread=2" }),
  )
})
