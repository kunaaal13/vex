import { join } from "node:path"

import { transformAsync } from "@babel/core"

/** Bundles the actual Worker without loading Vite, Wrangler, dotenv or Babel configuration. */
export async function buildWorker(directory: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "../../server/entry.ts")],
    target: "browser",
    format: "esm",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
    outdir: join(directory, "worker"),
    define: {
      __VEX_LOCAL_DEV__: "false",
      "process.env.NODE_ENV": '"production"',
    },
    plugins: [
      {
        name: "worker-callable-decorators",
        setup(build) {
          build.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
            const source = await Bun.file(path).text()

            if (!/@\w+\(/.test(source)) return { contents: source, loader: "ts" }

            const transformed = await transformAsync(source, {
              filename: path,
              babelrc: false,
              configFile: false,
              parserOpts: { plugins: ["typescript"] },
              plugins: [
                [
                  new URL(import.meta.resolve("@babel/plugin-proposal-decorators")).pathname,
                  { version: "2023-11" },
                ],
              ],
            })

            if (!transformed?.code) throw new Error(`Decorator transform returned no code: ${path}`)

            return { contents: transformed.code, loader: "ts" }
          })
        },
      },
    ],
  })

  if (!result.success) throw new AggregateError(result.logs, "Worker build failed")

  const output = result.outputs.find((file) => file.kind === "entry-point")

  if (!output) throw new Error("Worker build produced no entry point")

  return output.text()
}
