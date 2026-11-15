import { afterEach, expect, mock, test } from "bun:test"

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react"
import { useState } from "react"

import { renderPage } from "@/tests/app-harness"

import { Composer } from "./composer"
import { TooltipProvider } from "./tooltip"

afterEach(cleanup)

test("Shift+Tab keeps its normal navigation and the approval shortcut cycles only in the editor", async () => {
  const cycle = mock()
  const view = await renderPage(() => (
    <TooltipProvider>
      <Composer
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        label="Message"
        placeholder="Message"
        canSend={false}
        onCycleApproval={cycle}
      />
    </TooltipProvider>
  ))
  const editor = view.getByRole("textbox", { name: "Message" })

  editor.focus()
  const tab = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  })

  fireEvent(editor, tab)
  expect(tab.defaultPrevented).toBe(false)
  expect(cycle).not.toHaveBeenCalled()

  fireEvent.keyDown(editor, { key: "M", shiftKey: true, metaKey: true })
  expect(cycle).toHaveBeenCalledTimes(1)
})

test("send is a single enabled action and returns focus to the editor", async () => {
  const send = mock()
  const view = await renderPage(() => (
    <TooltipProvider>
      <Composer
        value="Hello"
        onChange={() => {}}
        onSubmit={send}
        label="Message"
        placeholder="Message"
        canSend
      />
    </TooltipProvider>
  ))
  const button = view.getByRole("button", { name: "Send" })
  const editor = view.getByRole("textbox", { name: "Message" })

  fireEvent.click(button)
  expect(send).toHaveBeenCalledTimes(1)
  expect(document.activeElement).toBe(editor)
})

test("a custom composer layout keeps its editor, attachments and controls usable", async () => {
  const attach = mock()
  const view = await renderPage(() => (
    <TooltipProvider>
      <Composer
        className="home-composer"
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        label="Message"
        placeholder="Message"
        canSend={false}
        attach={{ onClick: attach, disabled: false, tooltip: "Attach files" }}
        above={<span>Attached file</span>}
      />
    </TooltipProvider>
  ))
  const box = view.container.querySelector("[data-composer-box]")

  expect(box?.querySelector('[data-slot="prompt-editor"] [contenteditable="true"]')).toBeTruthy()
  expect(box?.querySelector('[data-slot="composer-attachments"]')?.textContent).toBe(
    "Attached file",
  )
  expect(box?.querySelector('[data-slot="composer-leading"]')).toBeTruthy()
  expect(box?.querySelector('[data-slot="composer-trailing"]')).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: "Attach files" }))
  expect(attach).toHaveBeenCalledTimes(1)
})

test("the send button stays accessible while the decorative ring mounts", async () => {
  function Draft() {
    const [ready, setReady] = useState(false)

    return (
      <TooltipProvider>
        <button type="button" onClick={() => setReady(true)}>
          Prepare
        </button>
        <Composer
          value={ready ? "Hello" : ""}
          onChange={() => {}}
          onSubmit={() => {}}
          label="Message"
          placeholder="Message"
          canSend={ready}
        />
      </TooltipProvider>
    )
  }

  const view = await renderPage(() => <Draft />)

  expect(view.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true)
  await act(async () => fireEvent.click(view.getByRole("button", { name: "Prepare" })))
  const send = view.getByRole("button", { name: "Send" })

  expect(send).toHaveProperty("disabled", false)
  expect(send.closest('[aria-hidden="true"]')).toBeNull()
})

test("an empty running chat stops, while a draft queues a message", async () => {
  const stop = mock()
  const send = mock()

  function RunningChat() {
    const [ready, setReady] = useState(false)

    return (
      <TooltipProvider>
        <button type="button" onClick={() => setReady(true)}>
          Prepare
        </button>
        <Composer
          value={ready ? "Next" : ""}
          onChange={() => {}}
          onSubmit={send}
          label="Message"
          placeholder="Message"
          canSend={ready}
          sendLabel="Queue"
          onStop={stop}
        />
      </TooltipProvider>
    )
  }

  const view = await renderPage(() => <RunningChat />)

  fireEvent.click(view.getByRole("button", { name: "Stop the reply" }))
  expect(stop).toHaveBeenCalledTimes(1)
  await act(async () => fireEvent.click(view.getByRole("button", { name: "Prepare" })))
  fireEvent.click(view.getByRole("button", { name: "Queue" }))
  expect(send).toHaveBeenCalledTimes(1)
  expect(stop).toHaveBeenCalledTimes(1)
})

test("recording exposes discard and transcribe controls, and discard releases the microphone", async () => {
  const stopTrack = mock()
  const beforeAudio = globalThis.AudioContext
  const beforeRecorder = globalThis.MediaRecorder
  const beforeDevices = navigator.mediaDevices

  class FakeAudio {
    createAnalyser() {
      return { fftSize: 1024, getByteTimeDomainData() {} }
    }
    createMediaStreamSource() {
      return { connect() {} }
    }
    async close() {}
  }

  class FakeRecorder {
    state = "inactive"
    mimeType = "audio/webm"
    addEventListener() {}
    start() {
      this.state = "recording"
    }
    stop() {
      this.state = "inactive"
    }
  }

  Object.defineProperty(globalThis, "AudioContext", {
    value: FakeAudio,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, "MediaRecorder", {
    value: FakeRecorder,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
    configurable: true,
  })

  try {
    const view = await renderPage(() => (
      <TooltipProvider>
        <Composer
          value=""
          onChange={() => {}}
          onSubmit={() => {}}
          label="Message"
          placeholder="Message"
          canSend={false}
        />
      </TooltipProvider>
    ))

    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Record a voice note" })),
    )
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Stop and transcribe" })).toBeTruthy(),
    )
    expect(view.getByRole("status").textContent).toBe("Recording")
    fireEvent.click(view.getByRole("button", { name: "Discard voice note" }))
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(view.getByRole("button", { name: "Record a voice note" })).toBeTruthy()
    expect(view.getByRole("status").textContent).toBe("")
    view.unmount()
  } finally {
    Object.defineProperty(globalThis, "AudioContext", {
      value: beforeAudio,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, "MediaRecorder", {
      value: beforeRecorder,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(navigator, "mediaDevices", { value: beforeDevices, configurable: true })
  }
})
