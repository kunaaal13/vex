/**
 * The liquid-metal hero mark: one WebGL2 quad, drawn over the page background.
 *
 * The stripe material is Paper Shaders' `liquidMetal` fragment shader
 * (Apache-2.0, https://github.com/paper-design/shaders), as shipped inside
 * metal-fx 2.0.11 and used by the desktop app. It is reproduced here with the
 * ring compositor, React and the image branches removed and the preset pinned
 * to the app's silver, so the site ships a few kilobytes rather than the
 * component bundle. See apps/site/README.md for the notice.
 *
 * Returns null when the browser cannot run WebGL2, so the caller can fall back
 * to the 2D orb. Nothing keeps running while the mark is off-screen, the tab is
 * hidden, the window is unfocused, or reduced motion is on — those paint one
 * still frame and stop.
 */

const VERT = `#version 300 es
in vec2 a_corner;

void main() {
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_repetition;
uniform float u_shift;
uniform float u_tint;

out vec4 fragColor;

#define PI 3.14159265358979323846
#define FIRST_FRAME_OFFSET 2.8

vec2 rotate(vec2 uv, float th) {
  return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
    -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1;
  i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
    + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
      dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float stripe(float c1, float c2, float p, vec3 w, float blur, float bump) {
  float ch = mix(c2, c1, smoothstep(0.0, 2.0 * blur, p));

  float border = w[0];
  ch = mix(ch, c2, smoothstep(border, border + 2.0 * blur, p));

  border = w[0] + 0.4 * (1.0 - bump) * w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2.0 * blur, p));

  border = w[0] + 0.5 * (1.0 - bump) * w[1];
  ch = mix(ch, c2, smoothstep(border, border + 2.0 * blur, p));

  border = w[0] + w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2.0 * blur, p));

  float gradient_t = (p - w[0] - w[1]) / w[2];
  float gradient = mix(c1, c2, smoothstep(0.0, 1.0, gradient_t));
  ch = mix(ch, gradient, smoothstep(border, border + 0.5 * blur, p));

  return mix(ch, 1.0 - min(1.0, (1.0 - ch) / max(u_tint, 0.0001)), u_tint);
}

void main() {
  float t = 0.3 * (u_time + FIRST_FRAME_OFFSET);
  float contour = 0.4;

  vec2 uv = gl_FragCoord.xy / u_res;
  uv.y = 1.0 - uv.y;

  float cycleWidth = u_repetition;

  vec2 shapeUV = uv - 0.5;
  shapeUV *= 0.67;
  float edge = pow(clamp(3.0 * length(shapeUV), 0.0, 1.0), 18.0);

  float opacity = 1.0 - smoothstep(0.9 - 2.0 * fwidth(edge), 0.9, edge);
  edge = 1.2 * edge;

  vec2 rotatedUV = uv - vec2(0.5);
  float angle = (-90.0 + 70.0) * PI / 180.0;
  float cosA = cos(angle);
  float sinA = sin(angle);
  rotatedUV = vec2(
    rotatedUV.x * cosA - rotatedUV.y * sinA,
    rotatedUV.x * sinA + rotatedUV.y * cosA
  ) + vec2(0.5);

  float diagBLtoTR = rotatedUV.x - rotatedUV.y;
  float diagTLtoBR = rotatedUV.x + rotatedUV.y;

  vec3 color1 = vec3(0.98, 0.98, 1.0);
  vec3 color2 = vec3(0.1, 0.1, 0.1 + 0.1 * smoothstep(0.7, 1.3, diagTLtoBR));

  vec2 grad_uv = uv - 0.5;

  float dist = length(grad_uv + vec2(0.0, 0.2 * diagBLtoTR));
  grad_uv = rotate(grad_uv, (0.25 - 0.2 * diagBLtoTR) * PI);
  float direction = grad_uv.x;

  float bump = pow(1.8 * dist, 1.2);
  bump = 1.0 - bump;
  bump *= pow(uv.y, 0.3);

  float thin1 = 0.12 / cycleWidth * (1.0 - 0.4 * bump);
  float thin2 = 0.07 / cycleWidth * (1.0 + 0.4 * bump);
  float wide = 1.0 - thin1 - thin2;

  float thin1_width = cycleWidth * thin1;
  float thin2_width = cycleWidth * thin2;

  float noise = snoise(uv - t);

  edge += (1.0 - edge) * 0.1 * noise;

  direction += diagBLtoTR;
  direction -= 2.0 * noise * diagBLtoTR * (smoothstep(0.0, 1.0, edge) * (1.0 - smoothstep(0.0, 1.0, edge)));
  direction *= mix(1.0, 1.0 - edge, smoothstep(0.5, 1.0, contour));
  direction -= 1.7 * edge * smoothstep(0.5, 1.0, contour);
  direction += 0.2 * pow(contour, 4.0) * (1.0 - smoothstep(0.0, 1.0, edge));

  bump *= clamp(pow(uv.y, 0.1), 0.3, 1.0);
  direction *= (0.1 + (1.1 - edge) * bump);

  direction *= (0.4 + 0.6 * (1.0 - smoothstep(0.5, 1.0, edge)));
  direction += 0.18 * (smoothstep(0.1, 0.2, uv.y) * (1.0 - smoothstep(0.2, 0.4, uv.y)));
  direction += 0.03 * (smoothstep(0.1, 0.2, 1.0 - uv.y) * (1.0 - smoothstep(0.2, 0.4, 1.0 - uv.y)));

  direction *= (0.5 + 0.5 * pow(uv.y, 2.0));
  direction *= cycleWidth;
  direction -= t;

  float dispersion = clamp(1.0 - bump, 0.0, 1.0);
  float dispersionRed = dispersion;
  dispersionRed += 0.03 * bump * noise;
  dispersionRed += 5.0 * (smoothstep(-0.1, 0.2, uv.y) * (1.0 - smoothstep(0.1, 0.5, uv.y))) * (smoothstep(0.4, 0.6, bump) * (1.0 - smoothstep(0.4, 1.0, bump)));
  dispersionRed -= diagBLtoTR;

  float dispersionBlue = dispersion * 1.3;
  dispersionBlue += (smoothstep(0.0, 0.4, uv.y) * (1.0 - smoothstep(0.1, 0.8, uv.y))) * (smoothstep(0.4, 0.6, bump) * (1.0 - smoothstep(0.4, 0.8, bump)));
  dispersionBlue -= 0.2 * edge;

  dispersionRed *= (u_shift / 20.0);
  dispersionBlue *= (u_shift / 20.0);

  float blur = 0.05 / 15.0 + 0.3 * contour;

  vec3 w = vec3(thin1_width, thin2_width, wide);
  w[1] -= 0.02 * smoothstep(0.0, 1.0, edge + bump);

  float stripeR = fract(direction + dispersionRed);
  float r = stripe(color1.r, color2.r, stripeR, w, blur + fwidth(stripeR), bump);
  float stripeG = fract(direction);
  float g = stripe(color1.g, color2.g, stripeG, w, blur + fwidth(stripeG), bump);
  float stripeB = fract(direction - dispersionBlue);
  float b = stripe(color1.b, color2.b, stripeB, w, blur + fwidth(stripeB), bump);

  vec3 color = vec3(r, g, b);
  color += 1.0 / 256.0 * (fract(sin(dot(0.014 * gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453123) - 0.5);

  float alpha = opacity * mix(1.0, 0.88, u_dark);

  fragColor = vec4(color * alpha, alpha);
}`

export interface Mark {
  /** The WebGL surface, for the caller to layer or sample. */
  canvas: HTMLCanvasElement
  /** Seconds on the mark's own clock for the frame currently painted. */
  readonly time: number
  /** Paint one frame at `seconds` without starting the loop, for a caller driving the clock. */
  paintAt(seconds: number): void
  /** Resume or pause the self-driven loop; a paused mark keeps painting its frozen frame. */
  setActive(active: boolean): void
  destroy(): void
}

export interface MarkOptions {
  /** Called when the surface is lost for good, so the caller can fall back. */
  onFail: () => void
}

const SPEED = 1
const REPETITION = 2.5
const SHIFT = 0.25
const TINT = { dark: 0.42, light: 0.3 }
/** Where a still frame freezes, so reduced motion shows metal rather than a blank. */
const STILL_SECONDS = 1.4

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)

  if (!shader) return null

  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader

  gl.deleteShader(shader)

  return null
}

export function startMark(host: HTMLElement, options: MarkOptions): Mark | null {
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: "low-power",
  })

  if (!context) return null

  // A narrowed name the closures below can capture without re-checking.
  const gl = context
  const releaseContext = () => gl.getExtension("WEBGL_lose_context")?.loseContext()

  const vertex = compile(gl, gl.VERTEX_SHADER, VERT)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAG)
  const program = gl.createProgram()

  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    gl.deleteProgram(program)
    releaseContext()

    return null
  }

  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)

  const linked = gl.getProgramParameter(program, gl.LINK_STATUS)
  const buffer = linked ? gl.createBuffer() : null

  if (!buffer) {
    gl.deleteProgram(program)
    releaseContext()

    return null
  }

  const corner = gl.getAttribLocation(program, "a_corner")

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  gl.useProgram(program)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(0, 0, 0, 0)

  const where = {
    res: gl.getUniformLocation(program, "u_res"),
    time: gl.getUniformLocation(program, "u_time"),
    dark: gl.getUniformLocation(program, "u_dark"),
    repetition: gl.getUniformLocation(program, "u_repetition"),
    shift: gl.getUniformLocation(program, "u_shift"),
    tint: gl.getUniformLocation(program, "u_tint"),
  }

  const dark = matchMedia("(prefers-color-scheme: dark)")
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let frame = 0
  let visible = true
  let started = 0
  let last = STILL_SECONDS
  let active = true
  let destroyed = false

  canvas.className = "mark-canvas"
  host.append(canvas)

  function paint(seconds: number) {
    const width = host.clientWidth

    if (!width) return

    const pixels = Math.round(width * Math.min(devicePixelRatio || 1, 2))

    last = seconds

    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels
      canvas.height = pixels
      gl.viewport(0, 0, pixels, pixels)
    }

    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(where.res, canvas.width, canvas.height)
    gl.uniform1f(where.time, seconds * SPEED)
    gl.uniform1f(where.dark, dark.matches ? 1 : 0)
    gl.uniform1f(where.repetition, REPETITION)
    gl.uniform1f(where.shift, SHIFT)
    gl.uniform1f(where.tint, dark.matches ? TINT.dark : TINT.light)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function still() {
    paint(last)
  }

  function tick(time: number) {
    paint((time - started) / 1000)
    frame = requestAnimationFrame(tick)
  }

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
  }

  function sync() {
    stop()

    if (destroyed) return

    if (reduced.matches || !active || !visible || document.hidden || !document.hasFocus()) {
      still()

      return
    }

    started = performance.now() - last * 1000
    frame = requestAnimationFrame(tick)
  }

  function destroy() {
    if (destroyed) return

    destroyed = true
    stop()
    resize.disconnect()
    viewport.disconnect()
    canvas.removeEventListener("webglcontextlost", onLost)
    document.removeEventListener("visibilitychange", sync)
    window.removeEventListener("focus", sync)
    window.removeEventListener("blur", onBlur)
    dark.removeEventListener("change", sync)
    reduced.removeEventListener("change", sync)
    canvas.remove()
    gl.useProgram(null)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
    releaseContext()
  }

  function onBlur() {
    window.setTimeout(sync, 0)
  }

  function onLost(event: Event) {
    event.preventDefault()
    destroy()
    options.onFail()
  }

  const resize = new ResizeObserver(() => {
    if (frame === 0) still()
  })

  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false
    sync()
  })

  resize.observe(host)
  viewport.observe(host)
  canvas.addEventListener("webglcontextlost", onLost)
  document.addEventListener("visibilitychange", sync)
  window.addEventListener("focus", sync)
  window.addEventListener("blur", onBlur)
  dark.addEventListener("change", sync)
  reduced.addEventListener("change", sync)
  sync()

  return {
    canvas,
    get time() {
      return last
    },
    paintAt(seconds: number) {
      paint(seconds)
    },
    setActive(next: boolean) {
      active = next
      sync()
    },
    destroy,
  }
}
