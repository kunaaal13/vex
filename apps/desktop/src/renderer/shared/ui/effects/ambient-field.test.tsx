import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"

import { cleanup, render } from "@testing-library/react"

import { AmbientDots } from "./ambient-dots"
import { createField, createFieldGl } from "./ambient-field"

/**
 * A browser keeps a small, fixed number of live WebGL contexts (16 in Chrome) and kills the oldest
 * to make room for a new one. Every mount of the ambient field takes one, and Home and every empty
 * chat mount it, so a context that outlives its canvas turns a session into a stale-context queue.
 * These tests hold the ledger: a context counts while it exists and stops counting only when its
 * `WEBGL_lose_context` extension releases it.
 */

const liveContexts = new Set<object>()

const glMethods = [
  "attachShader",
  "bindBuffer",
  "bufferData",
  "clear",
  "clearColor",
  "compileShader",
  "createBuffer",
  "createProgram",
  "createShader",
  "deleteBuffer",
  "deleteProgram",
  "deleteShader",
  "drawArrays",
  "enableVertexAttribArray",
  "getAttribLocation",
  "getProgramParameter",
  "getShaderParameter",
  "getUniformLocation",
  "linkProgram",
  "shaderSource",
  "uniform1f",
  "uniform2f",
  "uniform3f",
  "useProgram",
  "vertexAttribPointer",
  "viewport",
]

function fakeGl(): Record<string, unknown> {
  const gl: Record<string, unknown> = {}

  for (const name of glMethods) gl[name] = () => ({})

  gl.createShader = () => ({})
  gl.createProgram = () => ({})
  gl.createBuffer = () => ({})
  gl.getShaderParameter = () => true
  gl.getProgramParameter = () => true
  gl.getExtension = (name: string) =>
    name === "WEBGL_lose_context"
      ? {
          loseContext: () => {
            liveContexts.delete(gl)
          },
        }
      : null

  liveContexts.add(gl)

  return gl
}

/** A driver that accepts a context and then cannot link a program, which is the GPU fallback path. */
let brokenShaders = false

/** Only what the reference renderer touches when it is constructed and drawn. */
function fake2d(): Record<string, unknown> {
  return {
    setTransform: () => undefined,
    clearRect: () => undefined,
    fillRect: () => undefined,
    fillStyle: "",
  }
}

// The stub lives only while this file runs: left on the prototype, it hands every later test
// file a 2D context with no `beginPath`, and their avatars throw.
const realGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext")

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: fakeGetContext,
  })
})

afterAll(() => {
  if (realGetContext)
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", realGetContext)
})

/** The canvas contexts this file's renderers get: a bare 2D one, or a fake WebGL2 one. */
function fakeGetContext(id: string) {
  if (id === "2d") return fake2d()

  if (id !== "webgl2") return null

  const gl = fakeGl()

  if (brokenShaders) gl.getShaderParameter = () => false

  return gl
}

afterEach(() => {
  cleanup()
  liveContexts.clear()
})

describe("ambient field context lifecycle", () => {
  test("dispose releases the WebGL2 context it took", () => {
    const canvas = document.createElement("canvas")
    const renderer = createFieldGl(canvas)

    expect(renderer).not.toBeNull()
    expect(liveContexts.size).toBe(1)

    renderer?.dispose()

    expect(liveContexts.size).toBe(0)
  })

  test("200 create and dispose cycles leave no live context behind", () => {
    for (let index = 0; index < 200; index += 1) {
      createFieldGl(document.createElement("canvas"))?.dispose()
    }

    expect(liveContexts.size).toBe(0)
  })

  test("25 mounts of the field leave no live context behind", () => {
    for (let index = 0; index < 25; index += 1) {
      const view = render(<AmbientDots />)

      view.unmount()
    }

    expect(liveContexts.size).toBe(0)
  })

  test("the fallback canvas is released when WebGL2 cannot build a program", () => {
    brokenShaders = true

    const canvas = document.createElement("canvas")
    const attempt = (() => {
      try {
        return createField(canvas)
      } finally {
        brokenShaders = false
      }
    })()

    expect(attempt?.canvas).not.toBe(canvas)
    // The 2D fallback is painting, so the only context the browser still holds is a leaked one.
    expect(liveContexts.size).toBe(0)
  })
})
