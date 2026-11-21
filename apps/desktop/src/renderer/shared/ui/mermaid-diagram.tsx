import { errorMessage } from "@vex/core/shared/errors"
import DOMPurify from "dompurify"
import type * as PeleModule from "pele/lazy"
import { useCallback, useId, useRef, useState } from "react"

import { useLatest } from "@/shared/hooks/use-latest"

import { IconButton } from "./icon-button"
import { Maximize2 } from "./icons"
import { ImageViewer } from "./image-viewer"

type Pele = typeof PeleModule

let peleLoad: Promise<Pele> | null = null

/** Loads Pele's core once; each diagram type is its own chunk, loaded when one is drawn. */
function loadPele(): Promise<Pele> {
  peleLoad ??= import("pele/lazy").catch((cause: unknown) => {
    // A failed chunk load is forgotten, so the next diagram tries again.
    peleLoad = null

    throw cause
  })

  return peleLoad
}

let purifier: ReturnType<typeof DOMPurify> | null = null

/**
 * Pele escapes labels and links and images are off; this is defence in depth against anything
 * in a bot's (or a pasted) diagram that could navigate, run script or fetch.
 */
function sanitize(svg: string): Node {
  purifier ??= DOMPurify(window)

  return purifier.sanitize(svg, {
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    FORBID_TAGS: ["a", "image", "foreignObject", "style"],
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  })
}

/** The colours Pele draws with, which a standalone image cannot inherit from the chat. */
const PELE_COLORS = [
  "--pele-bg",
  "--pele-fg",
  "--pele-muted",
  "--pele-line",
  "--pele-surface",
  "--pele-surface-alt",
  "--pele-border",
  "--pele-accent",
  "--pele-critical",
  ...Array.from({ length: 8 }, (_, index) => `--pele-series-${index + 1}`),
]

/** The drawn diagram as a standalone SVG file, with its colours and the chat background baked in. */
function diagramImage(svg: SVGSVGElement): string {
  const serializer = new XMLSerializer()
  const copy = new DOMParser().parseFromString(serializer.serializeToString(svg), "image/svg+xml")
  const root = copy.documentElement
  const computed = getComputedStyle(svg)

  for (const name of PELE_COLORS) {
    const value = computed.getPropertyValue(name).trim()

    if (value) root.style.setProperty(name, value)
  }

  root.style.maxWidth = "none"
  root.style.backgroundColor = getComputedStyle(document.body).backgroundColor

  const file = new Blob([serializer.serializeToString(copy)], { type: "image/svg+xml" })

  return URL.createObjectURL(file)
}

/**
 * A Mermaid diagram drawn with Pele as themeable SVG: links, images and zoom off, the author's
 * direction kept (a wide diagram scales down instead of turning vertical). It opens full
 * screen in the image viewer from its corner button. `onError` gets why it could not be drawn.
 */
export function MermaidDiagram({
  source,
  onError,
}: {
  source: string
  onError: (message: string) => void
}) {
  const [image, setImage] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const sourceId = useId()

  const report = useLatest(onError)

  // A new callback per source, so React remounts the diagram when the source changes.
  const draw = useCallback(
    (container: HTMLSpanElement) => {
      const stop = new AbortController()

      const fail = (cause: unknown, fallback: string) => {
        if (!stop.signal.aborted) report.current(errorMessage(cause, fallback))
      }

      const mounting = loadPele()
        .then((pele) =>
          pele.mountAsync(container, source, {
            links: false,
            images: false,
            zoom: false,
            autoDirection: false,
            fontFamily: getComputedStyle(container).fontFamily,
            sanitize,
            onError: (cause) => fail(cause, "The diagram could not be drawn"),
          }),
        )
        .catch((cause: unknown) => {
          fail(cause, "The diagram renderer failed to load")

          return null
        })

      return () => {
        stop.abort()
        void mounting.then((mounted) => mounted?.destroy())
      }
    },
    [source, report],
  )

  const open = () => {
    const svg = frame.current?.querySelector("svg")
    const url = svg ? diagramImage(svg) : ""

    if (url) setImage(url)
  }

  const close = (next: boolean) => {
    if (next || !image) return

    URL.revokeObjectURL(image)
    setImage(null)
  }

  return (
    <>
      {/* A figure, not a button's content: its node labels stay readable instead of collapsing
          into one control's name, and the source describes it for a reader who wants all of it. */}
      <figure aria-describedby={sourceId} className="group/diagram relative m-0">
        <figcaption className="sr-only">Diagram</figcaption>
        <div ref={frame} className="block w-full overflow-x-auto rounded-md p-3">
          <span ref={draw} className="pele flex w-full justify-center" />
        </div>
        <pre id={sourceId} hidden>
          {source}
        </pre>
        <IconButton
          label="Open diagram full screen"
          size="xs"
          onClick={open}
          className="absolute top-1 right-1 opacity-0 transition-opacity group-hover/diagram:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
        >
          <Maximize2 />
        </IconButton>
      </figure>
      {image ? (
        <ImageViewer src={image} alt="Diagram" name="diagram.svg" open onOpenChange={close} />
      ) : null}
    </>
  )
}
