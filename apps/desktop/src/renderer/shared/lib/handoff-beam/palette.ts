/** The surface tone a beam draws on. */
export type BjorkTone = "dark" | "light"

/** The colours a beam draws with. */
export interface BeamColors {
  accent: string
  accentSoft: string
  text: string
}

/** Fallbacks per tone (our brand values) for when the CSS tokens cannot be read. */
const FALLBACK: Record<BjorkTone, BeamColors> = {
  dark: { accent: "#f2612d", accentSoft: "#f58056", text: "#ededed" },
  light: { accent: "#c74614", accentSoft: "#c74614", text: "#0d0d0d" },
}

function token(name: string): string {
  if (typeof document === "undefined") return ""

  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/**
 * The app's colours for a beam: the brand accent (`--brand`), its softer tint
 * (`--info-foreground`) and the text colour, read from the live theme.
 */
export function beamColors(tone: BjorkTone): BeamColors {
  const fallback = FALLBACK[tone]

  return {
    accent: token("--brand") || fallback.accent,
    accentSoft: token("--info-foreground") || fallback.accentSoft,
    text: token("--foreground") || fallback.text,
  }
}
