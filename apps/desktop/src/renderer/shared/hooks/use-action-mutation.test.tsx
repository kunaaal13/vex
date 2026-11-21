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

  return { ...view, router }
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
