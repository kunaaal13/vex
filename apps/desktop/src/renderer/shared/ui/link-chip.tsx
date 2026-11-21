// Link chips in chat: a site's favicon and name in place of a bare URL.

import { cn } from "cn"
import { type ReactNode, useCallback, useEffect, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import {
  cachedFavicon,
  describeLink,
  faviconUrl,
  hostnameOf,
  probeFavicon,
} from "@/shared/lib/link-chips"
import { GlobeIcon } from "@/shared/ui/icons"

/** 1em icon, middle-aligned with the label text beside it. */
const ICON = "mr-1 inline-block size-[1em] shrink-0 -translate-y-px align-middle"

/** The GitHub mark (simple-icons, CC0): the icon set ships no brand marks. */
function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  )
}

/**
 * A site's favicon, or a globe while it loads and when the site has none (same size, so nothing
 * shifts). Each host is fetched once per session.
 */
export function SiteFavicon({
  url,
  className,
  fallback,
}: {
  url: string
  className?: string
  /** Shown while loading and when the site has no icon; a globe by default. */
  fallback?: ReactNode
}) {
  const host = hostnameOf(url)

  const [status, setStatus] = useState(() => (host ? cachedFavicon(host) : "fail"))

  useEffect(() => {
    let live = true

    if (host) void probeFavicon(host).then((result) => live && setStatus(result))

    return () => {
      live = false
    }
  }, [host])

  if (status === "ok" && host) {
    return (
      <img
        src={faviconUrl(host)}
        alt=""
        aria-hidden="true"
        className={cn("rounded-xs object-contain", className)}
      />
    )
  }

  return fallback ?? <GlobeIcon aria-hidden="true" className={className} />
}

/**
 * A link's leading icon: the GitHub mark for GitHub, the site's favicon otherwise. Links in chat
 * are model-authored, so the favicon is fetched only once the reader points at or focuses the
 * link; until then (and for a host never asked about) a globe stands in, and no request names it.
 */
export function LinkIcon({ url, className = ICON }: { url: string; className?: string }) {
  const host = hostnameOf(url)
  const [link, setLink] = useState<HTMLElement | null>(null)
  const [wanted, setWanted] = useState(() => host !== null && cachedFavicon(host) !== undefined)
  const holder = useCallback(
    (node: HTMLSpanElement | null) => setLink(node?.closest("a") ?? null),
    [],
  )

  useEventListener("pointerenter", () => setWanted(true), { target: link, enabled: !wanted })
  useEventListener("focusin", () => setWanted(true), { target: link, enabled: !wanted })

  if (describeLink(url).isGitHub) return <GitHubMark className={className} />

  return (
    <span ref={holder} className="contents">
      {wanted ? (
        <SiteFavicon url={url} className={className} />
      ) : (
        <GlobeIcon aria-hidden="true" className={className} />
      )}
    </span>
  )
}

/** A bare URL as a short chip: favicon plus `owner/repo#12` or the URL without its scheme. */
export function InlineLinkChip({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={url}
      className="mx-0.5 inline max-w-full rounded-xs font-medium [overflow-wrap:anywhere] text-info underline-offset-2 hover:underline focus-visible:focus-ring"
    >
      <LinkIcon url={url} />
      {describeLink(url).label}
    </a>
  )
}

/** Link class for authored `[label](https://…)` links: accent text, underline on hover. */
export const EXTERNAL_LINK_CLASS = "inline font-medium text-info underline-offset-2 hover:underline"
