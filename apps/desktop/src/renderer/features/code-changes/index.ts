import { lazy } from "react"

export { type ChangesPatchLoader, type ChangesScope } from "./model/use-changes-patch"

export type { ChangesTarget } from "./ui/changes-panel"

export { TurnChanges } from "./ui/turn-changes"

/**
 * The diff drawer, loaded when a turn's changes are opened: the diff viewer and the file tree
 * behind it are several hundred kilobytes that a chat's first screen never draws.
 */
export const ChangesPanel = lazy(() =>
  import("./ui/changes-panel").then((module) => ({ default: module.ChangesPanel })),
)
