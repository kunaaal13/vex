/**
 * Points the Worker's deploy config at the renderer build.
 *
 * `vite build` writes `dist/ssr/wrangler.json`, and the Cloudflare plugin only records an assets
 * directory there for a client environment that it builds itself. This app's page is built by
 * `scripts/build-web.ts` from the desktop renderer's own Vite config, so the plugin knows nothing
 * about it and drops `assets` from the config it writes. Without this step a deploy ships the API
 * with no page at all and `env.ASSETS` is undefined. Keep the values here in step with the
 * `assets` block in `wrangler.jsonc`, which is what `wrangler dev` reads.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

const api = join(import.meta.dirname, "..")
const configPath = join(api, "dist", "ssr", "wrangler.json")

const config: Record<string, unknown> = JSON.parse(readFileSync(configPath, "utf8"))

config.assets = {
  binding: "ASSETS",
  directory: relative(dirname(configPath), join(api, "web")),
  not_found_handling: "single-page-application",
  run_worker_first: true,
}

writeFileSync(configPath, `${JSON.stringify(config)}\n`)
