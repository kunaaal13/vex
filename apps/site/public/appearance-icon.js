const dark = matchMedia("(prefers-color-scheme: dark)")
let current

function paintIcon() {
  const href = dark.matches ? "/favicon-paper.svg" : "/favicon-ink.svg"

  if (current?.getAttribute("href") === href) return

  // Publish a new icon link so the browser updates a tab that is already open.
  const link = document.createElement("link")

  link.rel = "icon"
  link.type = "image/svg+xml"
  link.href = href
  current?.remove()
  document.head.append(link)
  current = link
}

paintIcon()
dark.addEventListener("change", paintIcon)
