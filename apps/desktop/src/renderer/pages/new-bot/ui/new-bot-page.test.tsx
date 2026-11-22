import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render } from "@testing-library/react"
import { pickOrb } from "@vex/core/bots/avatars"

import { AvatarFeedback, avatarSourceLabel } from "./new-bot-page"

test("avatarSourceLabel names each source honestly", () => {
  expect(avatarSourceLabel("byok")).toBe("AI pick · your key")
  expect(avatarSourceLabel("platform")).toBe("AI pick")
  expect(avatarSourceLabel("missing-key")).toBe("Classic pick")
  expect(avatarSourceLabel("unavailable")).toBe("Classic pick · AI unavailable")
  expect(avatarSourceLabel("no-fit")).toBe("Classic pick · no close style")
})

test("avatarSourceLabel is empty before a source is chosen", () => {
  expect(avatarSourceLabel(undefined)).toBe("")
})

test("pickOrb is stable for the same name and role", () => {
  const first = pickOrb("scout", "helps with trips", [])

  expect(pickOrb("scout", "helps with trips", [])).toEqual(first)
})

test("pickOrb gives different placeholders for different names and roles", () => {
  const first = pickOrb("scout", "helps with trips", [])
  const second = pickOrb("atlas", "writes code", [])

  expect(first).not.toEqual(second)
})

afterEach(cleanup)

const noRetry = () => undefined

test("inline avatar feedback announces loading without claiming an old source", () => {
  const view = render(
    <AvatarFeedback
      source="platform"
      error={null}
      loading={true}
      disabled={false}
      onRetry={noRetry}
    />,
  )

  expect(view.getByRole("status").textContent).toBe("Updating avatar…")
  expect(view.queryByText("AI pick")).toBeNull()
  expect(view.queryByRole("button")).toBeNull()
})

test("inline avatar feedback reports the source once selection finishes", () => {
  const view = render(
    <AvatarFeedback
      source="missing-key"
      error={null}
      loading={false}
      disabled={false}
      onRetry={noRetry}
    />,
  )

  expect(view.getByRole("status").textContent).toBe("Classic pick")
  expect(view.queryByRole("button")).toBeNull()
})

test("avatar failure retains a non-submitting retry beside its message", () => {
  let retries = 0
  const retry = () => {
    retries += 1
  }
  const view = render(
    <AvatarFeedback
      source="platform"
      error="Could not choose an avatar."
      loading={false}
      disabled={false}
      onRetry={retry}
    />,
  )
  const button = view.getByRole("button", { name: "Retry avatar" })

  expect(view.getByRole("status").textContent).toBe("Could not choose an avatar.")
  expect(button.getAttribute("type")).toBe("button")
  expect(view.queryByText("AI pick")).toBeNull()
  fireEvent.click(button)
  expect(retries).toBe(1)
})

test("avatar retry remains disabled during bot creation", () => {
  let retries = 0
  const retry = () => {
    retries += 1
  }
  const view = render(
    <AvatarFeedback
      source={undefined}
      error="Try again."
      loading={false}
      disabled={true}
      onRetry={retry}
    />,
  )
  const button = view.getByRole("button", { name: "Retry avatar" })

  expect(button.hasAttribute("disabled")).toBe(true)
  fireEvent.click(button)
  expect(retries).toBe(0)
})
