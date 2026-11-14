import { Camera, Geometry, Mesh, Program, Renderer, Transform } from "ogl"
import { useEffect, useRef, useState } from "react"

/**
 * A raymarched plasma wave, ported from vex-old. Two sinusoidal tube fields are marched from a
 * camera at z = -7; whichever tube is nearer at each step wins the colour, and the two colours
 * blend by that weight. It is a decorative background, so it is `aria-hidden` and costs nothing
 * when it is not on screen.
 *
 * The shader is the original: `MAX_STEPS` 14 is the loop budget that keeps it cheap enough to run
 * at frame rate on integrated graphics.
 */

const VERTEX = /* glsl */ `
attribute vec2 position;

void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const FRAGMENT = /* glsl */ `
precision mediump float;

uniform float iTime;
uniform vec2 iResolution;
uniform vec2 uOffset;
uniform float uRotation;
uniform float uFocalLength;
uniform float uSpeed1;
uniform float uSpeed2;
uniform float uDir2;
uniform float uBend1;
uniform float uBend2;
uniform vec3 uColor1;
uniform vec3 uColor2;

const float lt = 0.3;
const float pi = 3.14159;
const float pi2 = 6.28318;
const float pi_2 = 1.5708;
#define MAX_STEPS 14

void mainImage(out vec4 C, in vec2 U) {
  float t = iTime * pi;
  float s = 1.0;
  float d = 0.0;
  vec2 R = iResolution;

  vec3 o = vec3(0.0, 0.0, -7.0);
  vec3 u = normalize(vec3((U - 0.5 * R) / R.y, uFocalLength));
  vec2 k = vec2(0.0);
  vec3 p;

  float t1 = t * 0.7;
  float t2 = t * 0.9;
  float tSpeed1 = t * uSpeed1;
  float tSpeed2 = t * uSpeed2 * uDir2;

  for (int i = 0; i < MAX_STEPS; ++i) {
    p = o + u * d;
    p.x -= 15.0;

    float px = p.x;
    float wob1 = uBend1 + sin(t1 + px * 0.8) * 0.1;
    float wob2 = uBend2 + cos(t2 + px * 1.1) * 0.1;

    float px2 = px + pi_2;
    vec2 sinOffset = sin(vec2(px, px2) + tSpeed1) * wob1;
    vec2 cosOffset = cos(vec2(px, px2) + tSpeed2) * wob2;

    vec2 yz = p.yz;
    float pxLt = px + lt;
    k.x = max(pxLt, length(yz - sinOffset) - lt);
    k.y = max(pxLt, length(yz - cosOffset) - lt);

    float current = min(k.x, k.y);
    s = min(s, current);
    if (s < 0.001 || d > 300.0) break;
    d += s * 0.7;
  }

  float sqrtD = sqrt(d);
  vec3 raw = max(cos(d * pi2) - s * sqrtD - vec3(k, 0.0), 0.0);
  raw.gb += 0.1;
  float maxC = max(raw.r, max(raw.g, raw.b));
  if (maxC < 0.15) discard;

  raw = raw * 0.4 + raw.brg * 0.6 + raw * raw;
  float lum = dot(raw, vec3(0.299, 0.587, 0.114));
  float w1 = max(0.0, 1.0 - k.x * 2.0);
  float w2 = max(0.0, 1.0 - k.y * 2.0);
  float wt = w1 + w2 + 0.001;
  vec3 c = (uColor1 * w1 + uColor2 * w2) / wt * lum * 3.5;
  C = vec4(c, 1.0);
}

void main() {
  vec2 coord = gl_FragCoord.xy + uOffset;
  coord -= 0.5 * iResolution;
  float c = cos(uRotation);
  float s = sin(uRotation);
  coord = mat2(c, -s, s, c) * coord;
  coord += 0.5 * iResolution;

  vec4 color;
  mainImage(color, coord);
  gl_FragColor = color;
}
`

/** Whether this browser can run the shader. `ogl`'s Renderer throws a TypeError rather than
 *  returning null when there is no WebGL2 context, so this is checked before it is constructed. */
function hasWebGL2(): boolean {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"))
  } catch {
    return false
  }
}

/** Silver in both themes: the plasma is a sheen, not a colour. */
const SILVER: [string, string] = ["#c8c8cc", "#8a8a8f"]

function hexToRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16) / 255,
    Number.parseInt(hex.slice(3, 5), 16) / 255,
    Number.parseInt(hex.slice(5, 7), 16) / 255,
  ]
}

export interface PlasmaWaveProps {
  colors?: [string, string]
  speed1?: number
  speed2?: number
  dir2?: number
  focalLength?: number
  bend1?: number
  bend2?: number
  rotationDeg?: number
  xOffset?: number
  yOffset?: number
  className?: string
}

export function PlasmaWave({
  xOffset = 0,
  yOffset = 0,
  rotationDeg = 0,
  focalLength = 0.8,
  speed1 = 0.05,
  speed2 = 0.05,
  dir2 = 1,
  bend1 = 1,
  bend2 = 0.5,
  colors = SILVER,
  className = "",
}: PlasmaWaveProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // The values the renderer is constructed with, captured once at mount. `useState`'s initialiser
  // runs a single time, so this is a plain object rather than a ref read during render.
  const [initialSnapshot] = useState(() => ({
    xOffset,
    yOffset,
    rotationDeg,
    focalLength,
    speed1,
    speed2,
    dir2,
    bend1,
    bend2,
    colors,
  }))
  const settingsRef = useRef(initialSnapshot)

  useEffect(() => {
    settingsRef.current = {
      xOffset,
      yOffset,
      rotationDeg,
      focalLength,
      speed1,
      speed2,
      dir2,
      bend1,
      bend2,
      colors,
    }
  }, [bend1, bend2, colors, dir2, focalLength, rotationDeg, speed1, speed2, xOffset, yOffset])

  useEffect(() => {
    const container = containerRef.current

    if (!container) return

    const initial = initialSnapshot

    if (!initial) return

    // A reduced-motion user gets nothing rather than a still frame: a frozen plasma reads as a
    // broken image, where an empty backdrop reads as a deliberate one.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    if (!hasWebGL2()) return

    const renderer = new Renderer({
      alpha: true,
      dpr: Math.min(window.devicePixelRatio, 1.5),
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    })
    const gl = renderer.gl

    gl.clearColor(0, 0, 0, 0)
    container.appendChild(gl.canvas)

    const camera = new Camera(gl)
    const scene = new Transform()
    const geometry = new Geometry(gl, {
      position: { size: 2, data: new Float32Array([-1, -1, 3, -1, -1, 3]) },
    })
    const resolution = new Float32Array([1, 1])
    const offset = new Float32Array([initial.xOffset, initial.yOffset])
    const program = new Program(gl, {
      vertex: VERTEX,
      fragment: FRAGMENT,
      uniforms: {
        iTime: { value: 0 },
        iResolution: { value: resolution },
        uOffset: { value: offset },
        uRotation: { value: (initial.rotationDeg * Math.PI) / 180 },
        uFocalLength: { value: initial.focalLength },
        uSpeed1: { value: initial.speed1 },
        uSpeed2: { value: initial.speed2 },
        uDir2: { value: initial.dir2 },
        uBend1: { value: initial.bend1 },
        uBend2: { value: initial.bend2 },
        uColor1: { value: hexToRgb(initial.colors[0]) },
        uColor2: { value: hexToRgb(initial.colors[1]) },
      },
    })

    new Mesh(gl, { geometry, program }).setParent(scene)

    const resize = () => {
      const { width, height } = container.getBoundingClientRect()

      // A container with no height yet divides by zero in the shader's `(U - 0.5 * R) / R.y`.
      if (width === 0 || height === 0) return

      renderer.setSize(width, height)
      resolution[0] = width * renderer.dpr
      resolution[1] = height * renderer.dpr
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    }

    const resizeObserver = new ResizeObserver(resize)

    resizeObserver.observe(container)
    resize()

    const startTime = performance.now()
    let frame = 0

    const update = (now: number) => {
      const current = settingsRef.current

      offset[0] = current.xOffset
      offset[1] = current.yOffset
      program.uniforms.iTime!.value = (now - startTime) * 0.001
      program.uniforms.uRotation!.value = (current.rotationDeg * Math.PI) / 180
      program.uniforms.uFocalLength!.value = current.focalLength
      program.uniforms.uSpeed1!.value = current.speed1
      program.uniforms.uSpeed2!.value = current.speed2
      program.uniforms.uDir2!.value = current.dir2
      program.uniforms.uBend1!.value = current.bend1
      program.uniforms.uBend2!.value = current.bend2
      program.uniforms.uColor1!.value = hexToRgb(current.colors[0])
      program.uniforms.uColor2!.value = hexToRgb(current.colors[1])
      renderer.render({ scene, camera })
      frame = requestAnimationFrame(update)
    }

    frame = requestAnimationFrame(update)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()

      if (gl.canvas.parentNode === container) container.removeChild(gl.canvas)

      gl.getExtension("WEBGL_lose_context")?.loseContext()
    }
  }, [initialSnapshot])

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`pointer-events-none h-full w-full ${className}`}
    />
  )
}
