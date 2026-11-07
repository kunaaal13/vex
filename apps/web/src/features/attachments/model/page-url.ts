/** Where a page a bot published is served (sandboxed, owner only): `/api/pages/<id>`. */
export function pageUrl(id: string): string {
  return `/api/pages/${id}`
}
