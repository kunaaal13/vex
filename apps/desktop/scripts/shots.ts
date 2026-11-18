/**
 * `bun run shots`: renders the app at two revisions, before and after, in light and dark at a wide
 * and a narrow viewport, into `screenshots/<before>-to-<after>/`, offscreen and with no window on
 * screen.
 *
 * The before revision defaults to `HEAD` and the after one to the working tree, so a plain run
 * captures the uncommitted change. `--before <ref>` and `--after <ref>` name any commit, branch or
 * tag; each revision's page is built in a temporary worktree, so nothing is checked out under your
 * feet. Both sides render at once, which is what keeps a full run inside a few minutes. Exits 1
 * when a screen fails to render, logs an error, comes back blank, or misses the column, gutter,
 * overflow, clipping or contrast its entry in `routes.ts` declares; the pair's contact sheets,
 * `report.json` and `measurements.json` hold what changed per screen.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"

import { electronBinary } from "./electron-binary"

const root = join(import.meta.dir, "..")
// The repository root: the screens that are not routes are read from each revision's own source.
const repo = join(import.meta.dir, "..", "..", "..")
const run = { before: "HEAD", after: "worktree", only: "", without: "" }

for (let index = 2; index < Bun.argv.length; index += 1) {
  const flag = Bun.argv[index]
  const value = Bun.argv[index + 1] ?? ""

  if (flag === "--before") run.before = value

  if (flag === "--after") run.after = value

  if (flag === "--only") run.only = value

  // Screens the head revision no longer has: declared here, reported as a difference, not a failure.
  if (flag === "--without") run.without = value
}

/** A ref as a folder name: `origin/main` becomes `origin-main`. */
const slug = (ref: string) => ref.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")

const out = join(root, "screenshots", `${slug(run.before)}-to-${slug(run.after)}`)

/** Every installed `node_modules` under the repo, as paths relative to it. */
function nodeModulesFolders(base: string, prefix = ""): string[] {
  const found: string[] = []

  for (const entry of readdirSync(join(base, prefix), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith("."))
      continue

    const path = join(prefix, entry.name)

    found.push(...nodeModulesFolders(base, path))
  }

  if (existsSync(join(base, prefix, "node_modules"))) found.push(join(prefix, "node_modules"))

  return found
}

/**
 * Gives a revision this checkout's dependencies without a second install. Bun's dependencies are
 * symlinks relative to the checkout they were installed in, so each folder is mirrored beside the
 * worktree; the workspace's own `@vex/*` links are not copied but pointed at the revision's own
 * packages, since that is the code being built.
 */
function shareDependencies(worktree: string) {
  for (const folder of nodeModulesFolders(repo)) {
    const source = join(repo, folder)
    const target = join(worktree, folder)

    if (!existsSync(source) || existsSync(target)) continue

    mkdirSync(target, { recursive: true })

    for (const entry of readdirSync(source)) {
      if (entry !== "@vex") symlinkSync(join(source, entry), join(target, entry))
    }

    const scope = join(source, "@vex")

    if (!existsSync(scope)) continue

    mkdirSync(join(target, "@vex"), { recursive: true })

    for (const entry of readdirSync(scope)) {
      const own = [join(worktree, "packages", entry), join(worktree, "apps", entry)].find((path) =>
        existsSync(path),
      )

      symlinkSync(own ?? join(scope, entry), join(target, "@vex", entry))
    }
  }
}

/** Builds a revision's page and preload, in place for the working tree or in a temporary worktree. */
async function buildRevision(
  ref: string,
  label: string,
): Promise<{ pageDir: string; preload: string; sourceDir: string }> {
  if (ref === "worktree") {
    await Bun.$`bun ${join(import.meta.dir, "build.ts")}`.cwd(root)

    return {
      pageDir: join(root, "dist", "renderer"),
      preload: join(root, "dist", "preload.cjs"),
      sourceDir: repo,
    }
  }

  const worktree = join(root, ".shots", "refs", `${label}-${slug(ref)}`)

  mkdirSync(join(root, ".shots", "refs"), { recursive: true })
  // A worktree left behind by an interrupted run is still registered with git.
  await Bun.$`git worktree remove --force ${worktree}`.cwd(root).nothrow().quiet()
  await Bun.$`git worktree prune`.cwd(root).quiet()
  await Bun.$`git worktree add --detach ${worktree} ${ref}`.cwd(root).quiet()

  shareDependencies(worktree)

  await Bun.$`bun ${join(worktree, "apps", "desktop", "scripts", "build.ts")}`.cwd(worktree)

  return {
    pageDir: join(worktree, "apps", "desktop", "dist", "renderer"),
    preload: join(worktree, "apps", "desktop", "dist", "preload.cjs"),
    // This revision's own server pages and can't-load page, for the screens that are not routes.
    sourceDir: worktree,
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
const labels = ["before", "after"] as const
const worktrees: string[] = []

/** How long one pass may run before it is killed; the sheets of a longer run would not fit. */
const PASS_MS = 600_000

/**
 * Runs one pass and returns its exit code. Exactly one process per pass: it is killed if it
 * outlives its budget, and it is never relaunched, so a stuck or noisy run ends instead of
 * repeating.
 */
async function harnessRun(env: Record<string, string>): Promise<number> {
  const child = Bun.spawn([electron, harness], {
    cwd: root,
    env: { ...Bun.env, SHOTS_RUN: out, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  })

  const budget = setTimeout(() => child.kill(), PASS_MS)

  try {
    return await child.exited
  } finally {
    clearTimeout(budget)
  }
}

try {
  const revisions = await Promise.all(
    labels.map(async (label) => {
      const ref = label === "before" ? run.before : run.after
      const revision = await buildRevision(ref, label)

      if (ref !== "worktree") worktrees.push(join(root, ".shots", "refs", `${label}-${slug(ref)}`))

      return revision
    }),
  )

  const codes = await Promise.all(
    labels.map(async (label, index) =>
      harnessRun({
        SHOTS_MODE: "capture",
        SHOTS_SIDE: label,
        SHOTS_PAGE_DIR: revisions[index]?.pageDir ?? "",
        SHOTS_PRELOAD: revisions[index]?.preload ?? "",
        SHOTS_SOURCE_DIR: revisions[index]?.sourceDir ?? "",
        ...(run.only ? { SHOTS_ONLY: run.only } : {}),
        // A screen the head revision removed is missing on the after side only, so the before
        // side still captures it and the pair shows what was lost.
        ...(run.without && label === "after" ? { SHOTS_WITHOUT: run.without } : {}),
      }),
    ),
  )
  // The head decides the run: the other side is the picture of what changed, so its own failures
  // are printed above and counted in the composed report, never as this run's verdict.
  const failed = codes[labels.indexOf("after")] ?? 0

  // A failed screen never costs the run its sheets: those images are the evidence of what broke.
  // Compose refuses by itself when a side left no manifest, and says which one.
  const composed = await harnessRun({
    SHOTS_MODE: "compose",
    SHOTS_SIDES: labels.join(","),
    ...(run.only ? { SHOTS_ONLY: run.only } : {}),
    ...(run.without ? { SHOTS_WITHOUT: run.without } : {}),
  })

  process.exitCode = failed !== 0 ? failed : composed
} finally {
  for (const worktree of worktrees) {
    await Bun.$`git worktree remove --force ${worktree}`.cwd(root).nothrow().quiet()
    rmSync(worktree, { recursive: true, force: true })
  }

  await Bun.$`git worktree prune`.cwd(root).nothrow().quiet()
}
