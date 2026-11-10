/**
 * Where a skill can be imported from: a GitHub file or folder, or any raw URL to a `SKILL.md`.
 * Pure: turns what the user pasted into the URL to download.
 */

const GITHUB_BLOB = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/

const GITHUB_TREE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/

const raw = (owner: string, repo: string, ref: string, path: string) =>
  `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`

/** The raw `SKILL.md` URL for a pasted link, or null when it is not one Kriyabot can read. */
export function skillMdUrl(input: string): string | null {
  const url = input.trim().replace(/\/+$/, "")

  if (!url.startsWith("https://")) return null

  const blob = GITHUB_BLOB.exec(url)

  if (blob) {
    const [, owner = "", repo = "", ref = "", path = ""] = blob

    return raw(owner, repo, ref, path)
  }

  const tree = GITHUB_TREE.exec(url)

  if (tree) {
    const [, owner = "", repo = "", ref = "", path = ""] = tree

    return raw(owner, repo, ref, `${path}/SKILL.md`)
  }

  return url.endsWith(".md") ? url : `${url}/SKILL.md`
}
