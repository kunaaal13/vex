import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { findAdapterScript, findCodexBinary } from "@vex/runner/adapter"

const { values } = parseArgs({
  options: { runtime: { type: "string" }, from: { type: "string" } },
  strict: true,
})

if (!values.runtime || !values.from) {
  throw new Error(
    "Usage: bun packages/runner/scripts/acp-startup-smoke.ts --runtime /absolute/runtime --from /adapter/runtime/base",
  )
}

if (process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec")) {
  throw new Error("Refusing adapter startup: this harness requires macOS sandbox-exec")
}

const runtime = realpathSync(resolve(values.runtime))
const from = realpathSync(resolve(values.from))
const appContents = runtime.indexOf(".app/Contents/")
const runtimeRoot = appContents < 0 ? null : runtime.slice(0, appContents + ".app/Contents".length)

if (
  runtimeRoot &&
  (!runtime.startsWith(`${runtimeRoot}/MacOS/`) ||
    !existsSync(join(runtimeRoot, "Info.plist")) ||
    !existsSync(join(runtimeRoot, "Frameworks/Electron Framework.framework")))
) {
  throw new Error("Electron runtime must be a main executable in a built app bundle")
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "vex-acp-smoke-")))
const outside = realpathSync(mkdtempSync(join(tmpdir(), "vex-acp-denied-")))
const sentinel = join(outside, "sentinel")

writeFileSync(sentinel, "Isolation probe, not a credential")

try {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dirname, "acp-startup-worker.ts")],
    outdir: root,
    naming: "worker.mjs",
    target: "node",
    format: "esm",
  })

  if (!built.success) throw new Error("Could not bundle the ACP startup worker")

  for (const engine of ["codex", "claude-code"] as const) {
    const found = findAdapterScript(engine, from)

    if (!found || !found.startsWith(`${join(from, "node_modules")}/`)) {
      throw new Error(`The ${engine} adapter is not installed directly under --from`)
    }

    const script = realpathSync(found)
    const moduleOffset = script.indexOf("/node_modules/")

    if (moduleOffset < 0) throw new Error("Adapter entry must resolve inside node_modules")

    const modules = script.slice(0, moduleOffset + "/node_modules".length)
    const codex = engine === "codex" ? findCodexBinary(script) : null

    if (engine === "codex" && !codex) throw new Error("The Codex native binary is not installed")

    const home = join(root, engine)
    const config = join(home, "config")
    const temp = join(home, "tmp")

    for (const directory of [
      home,
      config,
      temp,
      join(home, "cache"),
      join(home, "data"),
      join(home, "codex"),
      join(home, "claude"),
    ]) {
      mkdirSync(directory, { recursive: true })
    }

    const allowed = ["/System", "/usr/lib", "/usr/share", modules, root]

    if (runtimeRoot) allowed.push(runtimeRoot)

    const profile = [
      "(version 1)",
      "(deny default)",
      "(allow process*)",
      "(allow sysctl-read)",
      "(allow file-read-metadata)",
      '(allow file-read-data (literal "/") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom"))',
      `(allow file-read* (literal ${JSON.stringify(runtime)}))`,
      `(allow file-read* ${allowed.map((path) => `(subpath ${JSON.stringify(path)})`).join(" ")})`,
      '(allow file-read* (regex #"^/opt/homebrew/(Cellar|opt)/.*[.]dylib$"))',
      `(allow file-write* (subpath ${JSON.stringify(root)}) (literal "/dev/null"))`,
      "(deny network*)",
      "(deny mach-lookup)",
    ].join("\n")
    const policy = join(root, "smoke.sb")

    writeFileSync(policy, profile)

    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-f", policy, runtime, join(root, "worker.mjs"), engine, script, sentinel, codex ?? ""],
      {
        cwd: home,
        env: {
          HOME: home,
          XDG_CONFIG_HOME: config,
          XDG_CACHE_HOME: join(home, "cache"),
          XDG_DATA_HOME: join(home, "data"),
          CODEX_HOME: join(home, "codex"),
          CLAUDE_CONFIG_DIR: join(home, "claude"),
          TMPDIR: temp,
          PATH: "/usr/bin:/bin",
          LANG: "en_US.UTF-8",
          OPENSSL_CONF: "/dev/null",
          ELECTRON_RUN_AS_NODE: "1",
        },
        encoding: "utf8",
        timeout: 25_000,
        maxBuffer: 100_000,
      },
    )

    if (result.stdout) process.stdout.write(result.stdout)

    if (result.stderr) process.stderr.write(result.stderr)

    if (result.error || result.status !== 0) {
      throw new Error(
        `${engine} startup smoke failed (status ${result.status}, signal ${result.signal})`,
      )
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
}
