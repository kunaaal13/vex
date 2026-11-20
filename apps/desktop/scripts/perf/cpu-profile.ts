import { z } from "zod"

import type { ChromePage } from "./chrome"

const profileResult = z.object({
  profile: z.object({
    nodes: z.array(
      z.object({
        id: z.number(),
        callFrame: z.object({
          functionName: z.string(),
          url: z.string(),
          lineNumber: z.number(),
        }),
      }),
    ),
    samples: z.array(z.number()),
    timeDeltas: z.array(z.number()),
  }),
})

function summarize({ nodes, samples, timeDeltas }: z.infer<typeof profileResult>["profile"]) {
  const frames = new Map(nodes.map(({ id, callFrame }) => [id, callFrame]))
  const functions = new Map<string, { functionName: string; source: string; ms: number }>()
  let activeMs = 0

  for (const [index, id] of samples.entries()) {
    const frame = frames.get(id)

    if (!frame || frame.functionName === "(idle)") continue

    const functionName = frame.functionName || "(anonymous)"
    const asset = frame.url.split(/[?#]/, 1)[0]?.split("/").at(-1) || ""
    const source = asset ? `${asset}:${frame.lineNumber + 1}` : ""
    const key = JSON.stringify([functionName, source])
    const ms = (timeDeltas[index] ?? 0) / 1000
    const previous = functions.get(key)

    activeMs += ms

    if (previous) previous.ms += ms
    else functions.set(key, { functionName, source, ms })
  }

  const hotspots = Array.from(functions.values())
    .toSorted((a, b) => b.ms - a.ms)
    .slice(0, 12)
    .map(({ functionName, source, ms }) => ({ functionName, source, ms: Math.round(ms) }))

  return { activeMs: Math.round(activeMs), samples: samples.length, hotspots }
}

/** Profiles one optional diagnostic action and reports its most sampled functions. */
export async function profileMainThread<T>(page: ChromePage, exercise: () => Promise<T>) {
  await page.send("Profiler.enable")

  try {
    await page.send("Profiler.setSamplingInterval", { interval: 200 })
    await page.send("Profiler.start")
    const result = await exercise()
    const { profile } = profileResult.parse(await page.send("Profiler.stop"))

    return { result, ...summarize(profile) }
  } finally {
    await page.send("Profiler.disable")
  }
}
