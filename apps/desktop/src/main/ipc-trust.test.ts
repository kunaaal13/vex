import { expect, test } from "bun:test"

import { type MainPage, pushTarget, trustedSender } from "./ipc-trust"

/** The main window's page, showing `url`. */
function page(url: string, destroyed = false): MainPage {
  return { id: 1, mainFrame: { url }, isDestroyed: () => destroyed, getURL: () => url }
}

test("only the main window's top frame on the app's page is trusted", () => {
  const main = page("app://vex/chat")

  expect(trustedSender({ sender: { id: 1 }, senderFrame: main.mainFrame }, main)).toBe(true)
  // An iframe (a bot's view) in the same window.
  expect(trustedSender({ sender: { id: 1 }, senderFrame: { url: "app://vex/view" } }, main)).toBe(
    false,
  )
  // Another window.
  expect(trustedSender({ sender: { id: 2 }, senderFrame: main.mainFrame }, main)).toBe(false)
  expect(trustedSender({ sender: { id: 1 }, senderFrame: null }, main)).toBe(false)
  expect(trustedSender({ sender: { id: 1 }, senderFrame: main.mainFrame }, null)).toBe(false)
})

test("the top frame is not trusted once it shows another page", () => {
  const away = page("https://evil.example/")

  expect(trustedSender({ sender: { id: 1 }, senderFrame: away.mainFrame }, away)).toBe(false)
})

test("pushes go only to a live window showing the app's page", () => {
  const main = page("app://vex/chat")

  expect(pushTarget(main)).toBe(main)
  expect(pushTarget(page("https://evil.example/"))).toBeNull()
  expect(pushTarget(page("app://vex/chat", true))).toBeNull()
  expect(pushTarget(null)).toBeNull()
})
