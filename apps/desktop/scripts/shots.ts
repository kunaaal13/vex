/**
 * `bun run shots`: renders the app at two revisions, before and after, in light and dark, into
 * `screenshots/<before>-to-<after>/`, offscreen and with no window on screen.
 *
 * The before revision defaults to `HEAD` and the after one to the working tree, so a plain run
 * captures the uncommitted change. `--before <ref>` and `--after <ref>` name any commit, branch or
 * tag; each revision's page is built in a temporary worktree, so nothing is checked out under your
 * feet. Exits 1 when a screen fails to render, logs an error or comes back blank; the pair's
 * contact sheets and `report.json` hold what changed per screen.
 */
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"

import { electronBinary } from "./electron-binary"

const root = join(import.meta.dir, "..")
const run = { before: "HEAD", after: "worktree" }

for (let index = 2; index < Bun.argv.length; index += 1) {
  const flag = Bun.argv[index]
  const value = Bun.argv[index + 1]

  if (flag === "--before" && value) run.before = value

  if (flag === "--after" && value) run.after = value
}

/** A ref as a folder name: `origin/main` becomes `origin-main`. */
const slug = (ref: string) => ref.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")

const out = join(root, "screenshots", `${slug(run.before)}-to-${slug(run.after)}`)

/** Builds a revision's page and preload, in place for the working tree or in a temporary worktree. */
async function buildRevision(
  ref: string,
  label: string,
): Promise<{ pageDir: string; preload: string }> {
  if (ref === "worktree") {
    await Bun.$`bun ${join(import.meta.dir, "build.ts")}`.cwd(root)

    return { pageDir: join(root, "dist", "renderer"), preload: join(root, "dist", "preload.cjs") }
  }

  const worktree = join(root, ".shots", "refs", `${label}-${slug(ref)}`)

  mkdirSync(join(root, ".shots", "refs"), { recursive: true })
  // A worktree left behind by an interrupted run is still registered with git.
  await Bun.$`git worktree remove --force ${worktree}`.cwd(root).nothrow().quiet()
  await Bun.$`git worktree prune`.cwd(root).quiet()
  await Bun.$`git worktree add --detach ${worktree} ${ref}`.cwd(root).quiet()

  // Bun's dependencies are symlinks relative to the checkout they were installed in; sharing the
  // two folders keeps its layout valid without a second install.
  for (const folder of ["node_modules", join("apps", "desktop", "node_modules")]) {
    const source = join(root, folder)
    const target = join(worktree, folder)

    if (existsSync(source) && !existsSync(target)) symlinkSync(source, target, "dir")
  }

  await Bun.$`bun ${join(worktree, "apps", "desktop", "scripts", "build.ts")}`.cwd(worktree)

  return {
    pageDir: join(worktree, "apps", "desktop", "dist", "renderer"),
    preload: join(worktree, "apps", "desktop", "dist", "preload.cjs"),
  }
}

const compiled = await Bun.build({
  entrypoints: [join(root, "src", "shots", "main.ts")],
  outdir: join(root, ".shots"),
  naming: "main.js",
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
const harness = join(root, ".shots", "main.js")
const labels = ["before", "after"]
const worktrees: string[] = []

async function harnessRun(env: Record<string, string>): Promise<number> {
  const child = Bun.spawn([electron, harness], {
    cwd: root,
    env: { ...Bun.env, SHOTS_RUN: out, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  })

  return child.exited
}

try {
  let code = 0

  for (const label of labels) {
    const ref = label === "before" ? run.before : run.after
    const revision = await buildRevision(ref, label)

    if (ref !== "worktree") worktrees.push(join(root, ".shots", "refs", `${label}-${slug(ref)}`))

    code = await harnessRun({
      SHOTS_MODE: "capture",
      SHOTS_SIDE: label,
      SHOTS_PAGE_DIR: revision.pageDir,
      SHOTS_PRELOAD: revision.preload,
    })

    // A side that could not render leaves nothing to pair; the compose run needs both.
    if (code !== 0) process.exit(code)
  }

  code = await harnessRun({ SHOTS_MODE: "compose", SHOTS_SIDES: labels.join(",") })

  process.exit(code)
} finally {
  for (const worktree of worktrees) {
    await Bun.$`git worktree remove --force ${worktree}`.cwd(root).nothrow().quiet()
    rmSync(worktree, { recursive: true, force: true })
  }

  await Bun.$`git worktree prune`.cwd(root).nothrow().quiet()
}
