import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

/** Electron's package folder, resolved from this app's manifest. */
export function electronDirectory(root: string): string {
  return dirname(createRequire(join(root, "package.json")).resolve("electron/package.json"))
}

/**
 * Electron's executable, downloading the binary first when it is missing: Bun skips Electron's
 * install script, so a fresh checkout has the package and not the app.
 */
export async function electronBinary(root: string): Promise<string> {
  const directory = electronDirectory(root)
  const path = join(directory, "path.txt")

  const missing = !existsSync(path) || !existsSync(join(directory, "dist"))

  if (missing) {
    console.log("Downloading Electron…")
    await Bun.$`node ${join(directory, "install.js")}`.cwd(root)
  }

  return join(directory, "dist", readFileSync(path, "utf8").trim())
}
