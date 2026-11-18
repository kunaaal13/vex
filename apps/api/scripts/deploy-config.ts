/**
 * Points the Worker's generated deploy config at the renderer build.
 *
 * `vite build` writes `dist/ssr/wrangler.json`, and `.wrangler/deploy/config.json` redirects a
 * plain `wrangler deploy` to it. The Cloudflare plugin only records an assets directory for a page
 * it builds itself, so this app's page, built by `scripts/build-web.ts` from the renderer's own
 * Vite config, is not in that config. Without this step a deploy ships the API with no page and
 * `env.ASSETS` is undefined. Keep these values in step with the `assets` block in
 * `wrangler.jsonc`, which is what local dev reads.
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
