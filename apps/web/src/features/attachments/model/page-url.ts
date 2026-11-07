import { PAGE_FRAME_VERSION, type PageAppearance } from "@kriyabot/protocol/pages"

/**
 * Where a page a bot published is served (sandboxed, owner only): `/api/pages/<id>?v=<frame>`.
 * With an appearance, the page starts in it instead of following the OS.
 */
export function pageUrl(id: string, appearance?: PageAppearance): string {
  const url = `/api/pages/${id}?v=${PAGE_FRAME_VERSION}`

  return appearance ? `${url}#kriya-theme=${appearance}` : url
}
