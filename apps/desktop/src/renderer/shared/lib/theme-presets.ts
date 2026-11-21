import type { CodeThemeId } from "./code-theme"
import type { ChromeTheme, ThemePreset } from "./theme-tokens"

/**
 * The curated presets: one look per colour family, each a real scheme rather than a hue rotated
 * off the default. Vex's own look lives in `theme-tokens.ts` because that file imports this one.
 *
 * Every preset carries both variants, so system appearance keeps working, and the code theme that
 * matches its scheme, so choosing a look changes code too. The five colours are all a preset
 * declares: text, borders, focus and the ambient texture are derived from them by the one token
 * contract in `theme-tokens.ts`, which also guarantees their contrast.
 */

/**
 * One variant of a preset: surface, ink, accent, then the three semantic hues.
 *
 * Each light surface carries a deliberate tint in its own family, so ten looks are ten tiles in a
 * picker rather than one white tile in ten faint samples. The tint is 2 to 4 percent of the
 * scheme's accent, plus a shade in the direction its scheme already leans (cool for GitHub, Nord
 * and Tokyo Night, warm for Gruvbox, solarized base2 for Solarized), and it never moves text below
 * 4.5:1: `theme-tokens.test.ts` measures every pair, and two looks never share a surface within a
 * perceptible distance.
 */
function chrome(
  surface: string,
  ink: string,
  accent: string,
  added: string,
  removed: string,
  skill: string,
): ChromeTheme {
  return {
    surface,
    ink,
    accent,
    contrast: 0,
    semanticColors: { diffAdded: added, diffRemoved: removed, skill },
  }
}

/** A preset's two variants and the code theme its scheme pairs with. */
function preset(
  id: string,
  label: string,
  light: ChromeTheme,
  dark: ChromeTheme,
  code: CodeThemeId,
): ThemePreset {
  return { id, label, light, dark, code }
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  preset(
    "vex-orange",
    "Vex Orange",
    chrome("#ffefeb", "#0d0d0d", "#c74614", "#047a32", "#c0261f", "#751ed9"),
    chrome("#111111", "#fcfcfc", "#f2612d", "#00a240", "#e02e2a", "#b06dff"),
    "pierre",
  ),
  preset(
    "catppuccin",
    "Catppuccin",
    chrome("#e9e4f4", "#4c4f69", "#8839ef", "#40a02b", "#d20f39", "#8839ef"),
    chrome("#1e1e2e", "#cdd6f4", "#cba6f7", "#a6e3a1", "#f38ba8", "#cba6f7"),
    "catppuccin",
  ),
  preset(
    "dracula",
    "Dracula",
    chrome("#fcf3fe", "#1f1f1f", "#644ac9", "#14710a", "#cb3a2a", "#644ac9"),
    chrome("#282a36", "#f8f8f2", "#ff79c6", "#50fa7b", "#ff5555", "#bd93f9"),
    "dracula",
  ),
  preset(
    "everforest",
    "Everforest",
    chrome("#eaf2de", "#4f5d65", "#8da101", "#8da101", "#f85552", "#df69ba"),
    chrome("#2d353b", "#d3c6aa", "#a7c080", "#a7c080", "#e67e80", "#d699b6"),
    "everforest",
  ),
  preset(
    "github",
    "GitHub",
    chrome("#e8f8ff", "#1f2328", "#0969da", "#1a7f37", "#cf222e", "#8250df"),
    chrome("#0d1117", "#e6edf3", "#1f6feb", "#3fb950", "#f85149", "#bc8cff"),
    "github",
  ),
  preset(
    "gruvbox",
    "Gruvbox",
    chrome("#f8eac4", "#3c3836", "#b57614", "#79740e", "#9d0006", "#8f3f71"),
    chrome("#282828", "#ebdbb2", "#fabd2f", "#b8bb26", "#fb4934", "#d3869b"),
    "gruvbox",
  ),
  preset(
    "nord",
    "Nord",
    chrome("#dde5e9", "#2e3440", "#5e81ac", "#4c7a4c", "#b3434c", "#9b6a92"),
    chrome("#2e3440", "#d8dee9", "#88c0d0", "#a3be8c", "#bf616a", "#b48ead"),
    "nord",
  ),
  preset(
    "rose-pine",
    "Rosé Pine",
    chrome("#ffe8ec", "#575279", "#d7827e", "#4f7f88", "#a8506b", "#8a6f9f"),
    chrome("#232136", "#e0def4", "#ea9a97", "#9ccfd8", "#eb6f92", "#c4a7e7"),
    "rose-pine",
  ),
  preset(
    "solarized",
    "Solarized",
    chrome("#f1eadc", "#55686f", "#268bd2", "#859900", "#dc322f", "#d33682"),
    chrome("#002b36", "#93a1a1", "#268bd2", "#859900", "#dc322f", "#d33682"),
    "solarized",
  ),
  preset(
    "tokyo-night",
    "Tokyo Night",
    chrome("#dbe0ee", "#30509f", "#2e7de9", "#4e6b2f", "#b8204a", "#7a41c8"),
    chrome("#1a1b26", "#a9b1d6", "#7aa2f7", "#9ece6a", "#f7768e", "#bb9af7"),
    "tokyo-night",
  ),
]
