/** A seeded hash of an integer to 0..1. */
function hash(n: number, seed: number): number {
  const x = Math.sin(n * 127.1 + seed * 311.7) * 43_758.5453

  return x - Math.floor(x)
}

/** Smooth 1D value noise for a seed: `noise(x)` glides between random values at whole numbers. */
export function valueNoise1D(seed: number): (x: number) => number {
  return (x) => {
    const i = Math.floor(x)

    const f = x - i

    const u = f * f * (3 - 2 * f)

    return hash(i, seed) * (1 - u) + hash(i + 1, seed) * u
  }
}
