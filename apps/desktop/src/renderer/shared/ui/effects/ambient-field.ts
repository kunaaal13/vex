/**
 * The ambient dot field: a grid of dots breathing in slow radial waves, brightening and leaning
 * toward the cursor when it passes through. Pure decoration, ported from vex-old-old.
 *
 * Two renderers paint the same field. The 2D canvas one is the reference: one `fillRect` per dot.
 * The WebGL2 one does the whole thing per pixel on a single full-canvas triangle, because a dot
 * never leaves its own cell (half size ≤ 1.6px plus lean ≤ 2.2px < 4px), so each pixel only needs
 * its own cell's dot.
 *
 * The shader reproduces how this browser's 2D canvas antialiases a fractional `fillRect` rather
 * than approximating it: software rasterizers use the pixel's overlap area (x coverage × y
 * coverage), Chrome's GPU canvas uses the smaller of the two. `probeMinCover` asks the browser
 * which one it is and passes the answer in as a uniform, so the two paths are pixel-identical.
 */

const PITCH = 8
const DOT = 2
const PEAK_OPACITY = 0.42
const FLOOR = 0.07

/**
 * Cursor halo: a wide gaussian (σ ≈ R·0.55) so the lift reads as a soft pool of light around the
 * cursor, not a spotlight.
 */
export const CURSOR_R = 190
const CURSOR_LIFT = 0.55
const CURSOR_PULL = 4
const TAU = Math.PI * 2

/** Everything one frame of the field depends on. Sizes are CSS px. */
export interface FieldFrame {
  width: number
  height: number
  dpr: number
  t: number
  curX: number
  curY: number
  curActive: number
  rgb: readonly [number, number, number]
  alphaScale: number
}

export interface FieldRenderer {
  draw(frame: FieldFrame): void
  dispose(): void
}

/** Size the backing store to the element; true when it has any area. */
function fit(canvas: HTMLCanvasElement, frame: FieldFrame): boolean {
  const w = Math.floor(frame.width * frame.dpr)
  const h = Math.floor(frame.height * frame.dpr)

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }

  return w > 0 && h > 0
}

/** Reference renderer: one fillRect per dot. Used where WebGL is missing. */
export function createField2d(canvas: HTMLCanvasElement): FieldRenderer | null {
  const ctx = canvas.getContext("2d")

  if (!ctx) return null

  let cachedWidth = 0
  let cachedHeight = 0
  let distances = new Float64Array(0)
  let diagonal = new Float64Array(0)

  return {
    draw(f) {
      if (!fit(canvas, f)) return

      const { width: w, height: h } = f
      const rgb = f.rgb.join(", ")

      ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const cx = w / 2
      const cy = h / 2
      const maxDist = Math.hypot(cx, cy) || 1
      const cols = Math.ceil(w / PITCH)
      const rows = Math.ceil(h / PITCH)

      if (w !== cachedWidth || h !== cachedHeight) {
        cachedWidth = w
        cachedHeight = h
        distances = new Float64Array(cols * rows)
        diagonal = new Float64Array(cols + rows - 1)

        for (let gy = 0; gy < rows; gy++) {
          for (let gx = 0; gx < cols; gx++) {
            const x = gx * PITCH + PITCH / 2
            const y = gy * PITCH + PITCH / 2

            distances[gy * cols + gx] = Math.hypot(x - cx, y - cy) / maxDist
          }
        }
      }

      const radialPhase = f.t / 1400
      const diagonalPhase = f.t / 2300

      for (let i = 0; i < diagonal.length; i++) {
        diagonal[i] = Math.sin(i / 14 + diagonalPhase) * 0.5
      }

      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const x = gx * PITCH + PITCH / 2
          const y = gy * PITCH + PITCH / 2
          const dist = distances[gy * cols + gx] ?? 0

          // Two overlapping waves: one breathing outward from the centre, one drifting
          // diagonally, so the field never reads as a plain bullseye.
          const wave = Math.sin(dist * 9 - radialPhase) * 0.5 + (diagonal[gx + gy] ?? 0)

          // Proximity lift: gaussian-ish falloff around the eased cursor.
          const cdx = x - f.curX
          const cdy = y - f.curY
          const cDist2 = cdx * cdx + cdy * cdy
          const lift = f.curActive
            ? f.curActive * Math.exp(-cDist2 / (2 * CURSOR_R * CURSOR_R * 0.3)) * CURSOR_LIFT
            : 0

          const opacity = Math.min(
            1,
            (Math.max(0, wave) * PEAK_OPACITY * (1 - dist * 0.55) + FLOOR + lift) * f.alphaScale,
          )

          if (opacity <= 0.02) continue

          ctx.fillStyle = `rgba(${rgb}, ${opacity.toFixed(3)})`

          const size = Math.max(1, DOT * (0.6 + opacity))
          // Lean: pull a few px toward the cursor, scaled by proximity.
          const lean = lift * CURSOR_PULL
          const invDist = lift ? 1 / (Math.sqrt(cDist2) || 1) : 0
          const px = x - cdx * invDist * lean
          const py = y - cdy * invDist * lean

          ctx.fillRect(px - size / 2, py - size / 2, size, size)
        }
      }
    },
    dispose() {},
  }
}

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
uniform vec2 u_size;      // CSS px
uniform float u_dpr;
uniform float u_bufH;     // device px
uniform vec2 u_phase;     // (t/1400, t/2300) mod 2π
uniform vec3 u_cursor;    // (x, y, active)
uniform vec3 u_rgb;       // 0..1
uniform float u_alphaScale;
uniform float u_minCover; // 1: min(x, y) coverage, 0: area
out vec4 o;
void main() {
  vec2 dev = vec2(gl_FragCoord.x, u_bufH - gl_FragCoord.y);
  vec2 css = dev / u_dpr;
  vec2 cell = floor(css / ${PITCH.toFixed(1)});
  vec2 c = cell * ${PITCH.toFixed(1)} + ${(PITCH / 2).toFixed(1)};
  vec2 mid = u_size * 0.5;
  float maxDist = max(length(mid), 1e-6);
  float dist = length(c - mid) / maxDist;
  float wave = sin(dist * 9.0 - u_phase.x) * 0.5 + sin((cell.x + cell.y) / 14.0 + u_phase.y) * 0.5;
  vec2 cd = c - u_cursor.xy;
  float cDist2 = dot(cd, cd);
  float lift = u_cursor.z * exp(-cDist2 / ${(2 * CURSOR_R * CURSOR_R * 0.3).toFixed(1)}) * ${CURSOR_LIFT.toFixed(2)};
  float opacity = min(1.0, (max(0.0, wave) * ${PEAK_OPACITY.toFixed(2)} * (1.0 - dist * 0.55) + ${FLOOR.toFixed(2)} + lift) * u_alphaScale);
  if (opacity <= 0.02) discard;
  opacity = floor(opacity * 1000.0 + 0.5) / 1000.0;
  float size = max(1.0, ${DOT.toFixed(1)} * (0.6 + opacity));
  float lean = lift * ${CURSOR_PULL.toFixed(1)};
  float d = sqrt(cDist2);
  vec2 center = c - cd * (1.0 / (d > 0.0 ? d : 1.0)) * lean;
  vec2 lo = (center - size * 0.5) * u_dpr;
  vec2 hi = (center + size * 0.5) * u_dpr;
  vec2 px = floor(dev);
  vec2 cover = clamp(min(hi, px + 1.0) - max(lo, px), 0.0, 1.0);
  float a = opacity * mix(cover.x * cover.y, min(cover.x, cover.y), u_minCover);
  if (a <= 0.0) discard;
  o = vec4(u_rgb * a, a);
}`

let minCover: boolean | null = null

/**
 * Which corner rule this browser's accelerated 2D canvas uses. The probe is big enough to get the
 * same (accelerated) canvas the reference field uses.
 */
function probeMinCover(): boolean {
  if (minCover !== null) return minCover

  minCover = false

  try {
    const canvas = document.createElement("canvas")

    canvas.width = canvas.height = 512

    const ctx = canvas.getContext("2d")

    if (ctx) {
      ctx.fillStyle = "#fff"
      ctx.fillRect(0.5, 0.5, 2, 2)
      // Corner pixel: the area rule gives 0.25 coverage, the min rule gives 0.5.
      minCover = (ctx.getImageData(0, 0, 1, 1).data[3] ?? 0) > 96
    }
  } catch {
    // A canvas that cannot be read keeps the area rule.
  }

  return minCover
}

/**
 * A renderer, and the canvas it actually paints on.
 *
 * The canvas is returned because a failed WebGL2 attempt still binds the element to a WebGL
 * context: `getContext("2d")` then returns null for the rest of that element's life, so the 2D
 * fallback can never run on it. A caller that gets null back has to swap in a fresh canvas.
 */
export interface FieldAttempt {
  renderer: FieldRenderer
  canvas: HTMLCanvasElement
}

/**
 * Hands a context back to the browser now instead of when it collects the canvas. A browser keeps
 * only a handful of live WebGL contexts (16 in Chrome) and kills the oldest for each new one, so a
 * context still held by a canvas nobody paints is one a later surface loses.
 */
function releaseContext(gl: WebGL2RenderingContext): void {
  gl.getExtension("WEBGL_lose_context")?.loseContext()
}

/** GPU renderer: one full-canvas triangle per frame, nothing per dot on the CPU. */
export function createFieldGl(canvas: HTMLCanvasElement): FieldRenderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
  })

  if (!gl) return null

  let uniforms: Record<string, WebGLUniformLocation | null> = {}
  let program: WebGLProgram | null = null
  let buffer: WebGLBuffer | null = null

  const build = (): boolean => {
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)

      if (!shader) return null

      gl.shaderSource(shader, source)
      gl.compileShader(shader)

      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader

      gl.deleteShader(shader)

      return null
    }

    const vs = compile(gl.VERTEX_SHADER, VERT)
    const fs = compile(gl.FRAGMENT_SHADER, FRAG)
    const next = vs && fs ? gl.createProgram() : null

    if (!vs || !fs || !next) {
      if (vs) gl.deleteShader(vs)

      if (fs) gl.deleteShader(fs)

      return false
    }

    gl.attachShader(next, vs)
    gl.attachShader(next, fs)
    gl.linkProgram(next)
    gl.deleteShader(vs)
    gl.deleteShader(fs)

    const linked = gl.getProgramParameter(next, gl.LINK_STATUS)
    const nextBuffer = linked ? gl.createBuffer() : null

    if (!nextBuffer) {
      gl.deleteProgram(next)

      return false
    }

    program = next
    buffer = nextBuffer
    gl.useProgram(next)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)

    const loc = gl.getAttribLocation(next, "p")

    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)

    uniforms = Object.fromEntries(
      [
        "u_size",
        "u_dpr",
        "u_bufH",
        "u_phase",
        "u_cursor",
        "u_rgb",
        "u_alphaScale",
        "u_minCover",
      ].map((name) => [name, gl.getUniformLocation(next, name)]),
    )

    return true
  }

  if (!build()) {
    // The element keeps this context for the rest of its life, and `createField` moves on to a
    // copy. Nothing else can reach the context on this one, so releasing it is the only way back.
    releaseContext(gl)

    return null
  }

  const cornerRule = probeMinCover() ? 1 : 0

  let lost = false

  const onLost = (event: Event) => {
    event.preventDefault()
    lost = true
  }

  const onRestored = () => {
    lost = !build()
  }

  canvas.addEventListener("webglcontextlost", onLost)
  canvas.addEventListener("webglcontextrestored", onRestored)

  return {
    draw(f) {
      if (lost || !fit(canvas, f)) return

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(uniforms.u_size ?? null, f.width, f.height)
      gl.uniform1f(uniforms.u_dpr ?? null, f.dpr)
      gl.uniform1f(uniforms.u_bufH ?? null, canvas.height)
      gl.uniform2f(uniforms.u_phase ?? null, (f.t / 1400) % TAU, (f.t / 2300) % TAU)
      gl.uniform3f(uniforms.u_cursor ?? null, f.curX, f.curY, f.curActive)
      gl.uniform3f(uniforms.u_rgb ?? null, f.rgb[0] / 255, f.rgb[1] / 255, f.rgb[2] / 255)
      gl.uniform1f(uniforms.u_alphaScale ?? null, f.alphaScale)
      gl.uniform1f(uniforms.u_minCover ?? null, cornerRule)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost)
      canvas.removeEventListener("webglcontextrestored", onRestored)

      if (buffer) gl.deleteBuffer(buffer)

      if (program) gl.deleteProgram(program)

      releaseContext(gl)
    },
  }
}

/**
 * The best renderer this browser can give us, on a canvas that can actually run it.
 *
 * Tries WebGL2 first, then the 2D reference. When WebGL2 takes the context but cannot build the
 * program, the element is spent, so this makes a new one before falling back. Returns null only
 * when neither renderer can be built at all.
 */
export function createField(preferred: HTMLCanvasElement): FieldAttempt | null {
  const gl = createFieldGl(preferred)

  if (gl) return { renderer: gl, canvas: preferred }

  // The attempt may have consumed the element's only context. A fresh canvas is cheap and is the
  // only way the fallback can work. It takes the element's classes, which is what keeps the
  // caller's sizing on the canvas that ends up in the document.
  const fallbackCanvas = document.createElement("canvas")

  fallbackCanvas.className = preferred.className
  const flat = createField2d(fallbackCanvas)

  if (!flat) return null

  return { renderer: flat, canvas: fallbackCanvas }
}
