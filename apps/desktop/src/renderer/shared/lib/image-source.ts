// Where a chat image comes from, so a model-authored one from another site never loads unasked.

/** An image the page may show at once, or one on another site that waits for the reader. */
export type ImageSource = { kind: "inline" } | { kind: "remote"; host: string }

/**
 * `data:` and `blob:` images and the app's own files show inline; anything else — another site,
 * or a URL that does not parse — is remote, and names its host (or the raw text) for the reader.
 * `origin` is the page's own (`location.origin`).
 */
export function imageSource(src: string, origin: string): ImageSource {
  let url: URL

  try {
    url = new URL(src, origin)
  } catch {
    return { kind: "remote", host: src }
  }

  if (url.protocol === "data:" || url.protocol === "blob:") return { kind: "inline" }

  const page = new URL(origin)

  // Compared by parts: a custom scheme such as the desktop's `app://vex` has an opaque `origin`.
  if (url.protocol === page.protocol && url.host === page.host) return { kind: "inline" }

  return { kind: "remote", host: url.host || src }
}
