/**
 * Vite omits the separately built renderer from its deploy config. Copy the source asset settings
 * and rebase the directory from apps/api to the generated config in dist/ssr.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

import { unstable_readConfig } from "wrangler"
import { z } from "zod"

const api = join(import.meta.dirname, "..")
const configPath = join(api, "dist", "ssr", "wrangler.json")

const config = z.looseObject({}).parse(JSON.parse(readFileSync(configPath, "utf8")))
const { assets } = unstable_readConfig(
  { config: join(api, "wrangler.jsonc") },
  { useRedirectIfAvailable: false },
)

if (!assets?.directory) throw new Error("The source Wrangler config needs an assets directory")

config.assets = {
  ...assets,
  directory: relative(dirname(configPath), resolve(api, assets.directory)),
}

writeFileSync(configPath, `${JSON.stringify(config)}\n`)
