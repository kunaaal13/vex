import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { listDirs } from "./project"

const home = realpathSync(mkdtempSync(join(tmpdir(), "vex-list-dirs-")))

afterAll(() => rmSync(home, { recursive: true, force: true }))

/** No folder here is a repository with a branch. */
const noBranch = async () => ""

test("a large folder lists its first 500 children by name, each with whether it is a git top", async () => {
  const folder = join(home, "many")

  mkdirSync(folder)

  // Created out of order, with hidden folders and plain files mixed in.
  for (let index = 520; index >= 0; index--) {
    const name = `d${String(index).padStart(3, "0")}`

    mkdirSync(join(folder, name))

    if (index % 7 === 0) mkdirSync(join(folder, name, ".git"))
  }

  mkdirSync(join(folder, ".hidden"))
  writeFileSync(join(folder, "file.txt"), "")

  const listing = await listDirs(noBranch, folder, home)

  expect(listing.dirs).toHaveLength(500)
  expect(listing.dirs[0]).toEqual({ name: "d000", path: join(folder, "d000"), git: true })
  expect(listing.dirs[1]).toEqual({ name: "d001", path: join(folder, "d001"), git: false })
  expect(listing.dirs.at(-1)?.name).toBe("d499")
  expect(listing.dirs.filter((dir) => dir.git)).toHaveLength(72)
  expect(listing).toMatchObject({ path: folder, parent: home, home, git: false, branch: null })
})

test("the folder is read after the call returns, not on the caller's turn", async () => {
  const folder = join(home, "later")

  mkdirSync(folder)

  const listing = listDirs(noBranch, folder, home)

  // A synchronous read would already have missed this folder.
  mkdirSync(join(folder, "added"))

  expect((await listing).dirs.map((dir) => dir.name)).toEqual(["added"])
})
