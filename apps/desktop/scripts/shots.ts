/**
 * `bun run shots`: renders the app at two revisions, before and after, in light and dark, into
 * `screenshots/<before>-to-<after>/`, offscreen and with no window on screen.
 *
 * The before revision defaults to `HEAD` and the after one to the working tree, so a plain run
 * captures the uncommitted change. `--before <ref>` and `--after <ref>` name any commit, branch or
 * tag; each revision is built in a temporary worktree, so nothing is checked out under your feet.
 * Exits 1 when a screen fails to render, logs an error or comes back blank; the pair's contact
 * sheets and `report.json` hold what changed per screen.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"

import { electronBinary } from "./electron-binary"

const root = join(import.meta.dir, "..")
const refs = { before: "HEAD", after: "worktree" }

for (let index = 2; index < Bun.argv.length; index += 1) {
  const flag = Bun.argv[index]
  const value = Bun.argv[index + 1]

  if (flag !== "--before" && flag !== "--after") throw new Error(`Unknown argument: ${flag}`)

  if (!value || value.startsWith("-")) throw new Error(`${flag} needs a ref`)

  refs[flag.slice(2) as "before" | "after"] = value
  index += 1
}

/** A ref as a folder name: `origin/main` becomes `origin-main`. */
const slug = (ref: string) => ref.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")

const scratch = join(root, ".shots")
const out = join(root, "screenshots", `${slug(refs.before)}-to-${slug(refs.after)}`)
const worktrees: string[] = []

/** Shares one installed `node_modules` folder with a worktree, keeping its own workspace packages. */
function shareDependencies(source: string, target: string, worktree: string): void {
  if (!existsSync(source)) return

  mkdirSync(target, { recursive: true })

  for (const name of readdirSync(source)) {
    if (name !== "@vex") symlinkSync(join(source, name), join(target, name), "dir")
  }

  const scoped = join(source, "@vex")

  if (!existsSync(scoped)) return

  // `@vex/*` is what a revision changes, so those links point into the worktree instead.
  mkdirSync(join(target, "@vex"), { recursive: true })

  for (const name of readdirSync(scoped)) {
    const own = existsSync(join(worktree, "apps", name))
      ? join(worktree, "apps", name)
      : join(worktree, "packages", name)

    symlinkSync(own, join(target, "@vex", name), "dir")
  }
}

/** Builds a revision's page and preload, in place for the working tree or in a temporary worktree. */
async function buildRevision(
  ref: string,
  label: string,
): Promise<{ pageDir: string; preload: string }> {
  if (ref === "worktree") {
    await Bun.$`bun ${join(import.meta.dir, "build.ts")}`.cwd(root)

    return { pageDir: join(root, "dist", "renderer"), preload: join(root, "dist", "preload.cjs") }
  }

  const commit = (await Bun.$`git rev-parse --verify ${`${ref}^{commit}`}`.cwd(root).text()).trim()
  const worktree = join(scratch, "refs", `${label}-${commit.slice(0, 10)}-${process.pid}`)

  mkdirSync(join(scratch, "refs"), { recursive: true })
  worktrees.push(worktree)
  await Bun.$`git worktree add --detach ${worktree} ${commit}`.cwd(root).quiet()

  shareDependencies(join(root, "node_modules"), join(worktree, "node_modules"), worktree)
  shareDependencies(
    join(root, "apps", "desktop", "node_modules"),
    join(worktree, "apps", "desktop", "node_modules"),
    worktree,
  )

  // Each package's own dependencies stay shared, so no second install is needed.
  for (const name of readdirSync(join(worktree, "packages"))) {
    const dependencies = join(root, "packages", name, "node_modules")

    if (existsSync(dependencies)) {
      symlinkSync(dependencies, join(worktree, "packages", name, "node_modules"), "dir")
    }
  }

  console.log(`${label}: ${ref} is ${commit}`)

  await Bun.$`bun ${join(worktree, "apps", "desktop", "scripts", "build.ts")}`.cwd(worktree)

  return {
    pageDir: join(worktree, "apps", "desktop", "dist", "renderer"),
    preload: join(worktree, "apps", "desktop", "dist", "preload.cjs"),
  }
}

const compiled = await Bun.build({
  entrypoints: [join(root, "src", "shots", "main.ts")],
  outdir: scratch,
  naming: `main-${process.pid}.js`,
  target: "node",
  format: "esm",
  external: ["electron"],
})

if (!compiled.success) {
  for (const message of compiled.logs) console.error(message)

  process.exit(1)
}

rmSync(out, { recursive: true, force: true })

const electron = await electronBinary(root)
const harness = join(scratch, `main-${process.pid}.js`)
const labels = ["before", "after"]

async function harnessRun(env: Record<string, string>): Promise<number> {
  const child = Bun.spawn([electron, harness], {
    cwd: root,
    env: { ...Bun.env, SHOTS_RUN: out, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  })

  return child.exited
}

let code = 0

try {
  for (const label of labels) {
    const revision = await buildRevision(label === "before" ? refs.before : refs.after, label)

    code = await harnessRun({
      SHOTS_MODE: "capture",
      SHOTS_SIDE: label,
      SHOTS_PAGE_DIR: revision.pageDir,
      SHOTS_PRELOAD: revision.preload,
    })

    // A side that could not render leaves nothing to pair; the compose run needs both.
    if (code !== 0) break
  }

  if (code === 0) {
    code = await harnessRun({ SHOTS_MODE: "compose", SHOTS_SIDES: labels.join(",") })
  }
} finally {
  for (const worktree of worktrees) {
    await Bun.$`git worktree remove --force ${worktree}`.cwd(root).nothrow().quiet()
    rmSync(worktree, { recursive: true, force: true })
  }

  rmSync(harness, { force: true })
  await Bun.$`git worktree prune`.cwd(root).nothrow().quiet()
}

process.exit(code)
