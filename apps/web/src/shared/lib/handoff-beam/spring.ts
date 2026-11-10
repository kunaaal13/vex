/** A spring's physics. */
export interface SpringConfig {
  stiffness: number
  damping: number
  mass: number
}

/** A spring's position and velocity, stepped in place. */
export interface SpringState {
  x: number
  v: number
}

/** The largest sub-step, so stiff springs stay stable on long frames. */
const SUBSTEP_S = 1 / 120

/** Moves `state` toward `target` by `dt` seconds (semi-implicit Euler, sub-stepped). */
export function stepSpring(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dt: number,
): void {
  let remaining = dt

  while (remaining > 0) {
    const step = Math.min(remaining, SUBSTEP_S)

    const force = -config.stiffness * (state.x - target) - config.damping * state.v

    state.v += (force / config.mass) * step
    state.x += state.v * step
    remaining -= step
  }
}
