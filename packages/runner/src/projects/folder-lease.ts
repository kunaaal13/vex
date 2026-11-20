import { resolve } from "node:path"

/**
 * Who works in each folder this runner touches. Any number of turns share a folder, but a change
 * to it (a restore, a git action, removing a worktree) holds it alone: no turn starts and no other
 * change runs until it finishes, and it never starts under a running turn. Pure bookkeeping: the
 * lease is taken before any awaited work, so nothing can slip in between the check and the work.
 */

/** Why a turn is refused while a change holds its folder. */
export const FOLDER_CHANGING = "Files in this folder are being changed. Try again in a moment."

/** Why a change is refused while another change holds the folder. */
export const FOLDER_CHANGE_RUNNING =
  "Another change to this folder is still running. Try again in a moment."

/** A turn's share of a folder; `release` frees it once, and a second call does nothing. */
export interface FolderLease {
  /** The folder's canonical path. */
  readonly folder: string
  release: () => void
}

/** The leases on this runner's folders, keyed by canonical path. */
export class FolderLeases {
  readonly #turns = new Map<string, number>()
  readonly #changing = new Set<string>()

  /** Admits a turn into `folder` beside any other turns; throws while a change holds it. */
  enterTurn(folder: string): FolderLease {
    const key = resolve(folder)

    if (this.#changing.has(key)) throw new Error(FOLDER_CHANGING)

    this.#turns.set(key, (this.#turns.get(key) ?? 0) + 1)

    let held = true

    return {
      folder: key,
      release: () => {
        if (!held) return

        held = false

        const left = (this.#turns.get(key) ?? 1) - 1

        if (left > 0) this.#turns.set(key, left)
        else this.#turns.delete(key)
      },
    }
  }

  /**
   * Runs `work` holding `folder` alone, and frees it however `work` ends. Throws `whileTurn`
   * without running it when a turn works there, or {@link FOLDER_CHANGE_RUNNING} when another
   * change holds it.
   */
  async change<T>(folder: string, whileTurn: string, work: () => Promise<T>): Promise<T> {
    const key = resolve(folder)

    if (this.#turns.has(key)) throw new Error(whileTurn)

    if (this.#changing.has(key)) throw new Error(FOLDER_CHANGE_RUNNING)

    this.#changing.add(key)

    try {
      return await work()
    } finally {
      this.#changing.delete(key)
    }
  }
}
