/**
 * Vite omits the separately built renderer from its deploy config. Copy the source asset settings
 * and rebase the directory from apps/api to the generated config in dist/ssr.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

import { unstable_readConfig } from "wrangler"
import { z } from "zod"

import { ManagedRunnerRelease } from "../server/durable-objects/runner-hub/managed-instabox"

const api = join(import.meta.dirname, "..")
const configPath = join(api, "dist", "ssr", "wrangler.json")

const config = z
  .looseObject({ vars: z.record(z.string(), z.json()).optional() })
  .parse(JSON.parse(readFileSync(configPath, "utf8")))
const { assets } = unstable_readConfig(
  { config: join(api, "wrangler.jsonc") },
  { useRedirectIfAvailable: false },
)

if (!assets?.directory) throw new Error("The source Wrangler config needs an assets directory")

config.assets = {
  ...assets,
  directory: relative(dirname(configPath), resolve(api, assets.directory)),
}

const releaseTrust = process.env["VEX_RUNNER_RELEASE_TRUST"]

if (releaseTrust) {
  const trust = ManagedRunnerRelease.omit({ installerSha256: true }).parse(JSON.parse(releaseTrust))
  const runner = join(api, "web", "runner")
  const { sequence } = z
    .object({ sequence: z.int().positive() })
    .parse(JSON.parse(readFileSync(join(runner, "release.json"), "utf8")))
  const installerSha256 = createHash("sha256")
    .update(readFileSync(join(runner, "install.sh")))
    .digest("hex")

  config.vars = {
    ...config.vars,
    VEX_MANAGED_RUNNER_RELEASE: {
      ...trust,
      minimumSequence: Math.max(trust.minimumSequence, sequence),
      installerSha256,
    },
  }
}

writeFileSync(configPath, `${JSON.stringify(config)}\n`)
