import type { ChromeTheme, ThemePreset, ThemeVariant } from "./theme-tokens"

/**
 * The orange Vex shipped before the monochrome switch, kept as a preset so anyone who liked it can
 * have it back in two clicks. Identical values to the old default.
 *
 * It lives here rather than in `theme-tokens.ts` because that file imports this one; putting it
 * there would make the two modules import each other and the preset table would be built while
 * this constant was still in its temporal dead zone.
 */
const ORANGE_COLORS: Record<ThemeVariant, ChromeTheme> = {
  light: {
    accent: "#c74614",
    surface: "#ffffff",
    ink: "#0d0d0d",
    contrast: 0,
    semanticColors: { diffAdded: "#047a32", diffRemoved: "#e02e2a", skill: "#751ed9" },
  },
  dark: {
    accent: "#f2612d",
    surface: "#111111",
    ink: "#fcfcfc",
    contrast: 0,
    semanticColors: { diffAdded: "#00a240", diffRemoved: "#e02e2a", skill: "#b06dff" },
  },
}

/**
 * Colour presets: well-known editor colour schemes, as the five colours the theme tokens derive
 * from. A preset offers the variants it has; the default (`kriyabot`, Vex's own look) lives in
 * `theme-tokens.ts`.
 */
export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    // The orange Vex shipped before the monochrome switch. Kept first so it is easy to find.
    id: "vex-orange",
    label: "Vex Orange",
    ...ORANGE_COLORS,
  },
  {
    id: "ayu",
    label: "Ayu",
    dark: {
      accent: "#e6b450",
      surface: "#0b0e14",
      ink: "#bfbdb6",
      contrast: 0,
      semanticColors: { diffAdded: "#7fd962", diffRemoved: "#ea6c73", skill: "#cda1fa" },
    },
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    light: {
      accent: "#8839ef",
      surface: "#eff1f5",
      ink: "#4c4f69",
      contrast: 0,
      semanticColors: { diffAdded: "#40a02b", diffRemoved: "#d20f39", skill: "#8839ef" },
    },
    dark: {
      accent: "#cba6f7",
      surface: "#1e1e2e",
      ink: "#cdd6f4",
      contrast: 0,
      semanticColors: { diffAdded: "#a6e3a1", diffRemoved: "#f38ba8", skill: "#cba6f7" },
    },
  },
  {
    id: "dracula",
    label: "Dracula",
    dark: {
      accent: "#ff79c6",
      surface: "#282a36",
      ink: "#f8f8f2",
      contrast: 0,
      semanticColors: { diffAdded: "#50fa7b", diffRemoved: "#ff5555", skill: "#ff79c6" },
    },
  },
  {
    id: "everforest",
    label: "Everforest",
    light: {
      accent: "#93b259",
      surface: "#fdf6e3",
      ink: "#5c6a72",
      contrast: 0,
      semanticColors: { diffAdded: "#8da101", diffRemoved: "#f85552", skill: "#df69ba" },
    },
    dark: {
      accent: "#a7c080",
      surface: "#2d353b",
      ink: "#d3c6aa",
      contrast: 0,
      semanticColors: { diffAdded: "#a7c080", diffRemoved: "#e67e80", skill: "#d699b6" },
    },
  },
  {
    id: "github",
    label: "GitHub",
    light: {
      accent: "#0969da",
      surface: "#ffffff",
      ink: "#1f2328",
      contrast: 0,
      semanticColors: { diffAdded: "#1a7f37", diffRemoved: "#cf222e", skill: "#8250df" },
    },
    dark: {
      accent: "#1f6feb",
      surface: "#0d1117",
      ink: "#e6edf3",
      contrast: 0,
      semanticColors: { diffAdded: "#3fb950", diffRemoved: "#f85149", skill: "#bc8cff" },
    },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    light: {
      accent: "#458588",
      surface: "#fbf1c7",
      ink: "#3c3836",
      contrast: 0,
      semanticColors: { diffAdded: "#3c3836", diffRemoved: "#cc241d", skill: "#b16286" },
    },
    dark: {
      accent: "#458588",
      surface: "#282828",
      ink: "#ebdbb2",
      contrast: 0,
      semanticColors: { diffAdded: "#ebdbb2", diffRemoved: "#cc241d", skill: "#b16286" },
    },
  },
  {
    id: "material",
    label: "Material",
    dark: {
      accent: "#80cbc4",
      surface: "#212121",
      ink: "#eeffff",
      contrast: 0,
      semanticColors: { diffAdded: "#c3e88d", diffRemoved: "#f07178", skill: "#c792ea" },
    },
  },
  {
    id: "monokai",
    label: "Monokai",
    dark: {
      accent: "#99947c",
      surface: "#272822",
      ink: "#f8f8f2",
      contrast: 0,
      semanticColors: { diffAdded: "#86b42b", diffRemoved: "#c4265e", skill: "#8c6bc8" },
    },
  },
  {
    id: "night-owl",
    label: "Night Owl",
    dark: {
      accent: "#44596b",
      surface: "#011627",
      ink: "#d6deeb",
      contrast: 0,
      semanticColors: { diffAdded: "#c5e478", diffRemoved: "#ef5350", skill: "#c792ea" },
    },
  },
  {
    id: "nord",
    label: "Nord",
    dark: {
      accent: "#88c0d0",
      surface: "#2e3440",
      ink: "#d8dee9",
      contrast: 0,
      semanticColors: { diffAdded: "#a3be8c", diffRemoved: "#bf616a", skill: "#b48ead" },
    },
  },
  {
    id: "one",
    label: "One",
    light: {
      accent: "#526fff",
      surface: "#fafafa",
      ink: "#383a42",
      contrast: 0,
      semanticColors: { diffAdded: "#3bba54", diffRemoved: "#e45649", skill: "#526fff" },
    },
    dark: {
      accent: "#4d78cc",
      surface: "#282c34",
      ink: "#abb2bf",
      contrast: 0,
      semanticColors: { diffAdded: "#8cc265", diffRemoved: "#e05561", skill: "#c162de" },
    },
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    light: {
      accent: "#d7827e",
      surface: "#faf4ed",
      ink: "#575279",
      contrast: 0,
      semanticColors: { diffAdded: "#56949f", diffRemoved: "#797593", skill: "#907aa9" },
    },
    dark: {
      accent: "#ea9a97",
      surface: "#232136",
      ink: "#e0def4",
      contrast: 0,
      semanticColors: { diffAdded: "#9ccfd8", diffRemoved: "#908caa", skill: "#c4a7e7" },
    },
  },
  {
    id: "solarized",
    label: "Solarized",
    light: {
      accent: "#b58900",
      surface: "#fdf6e3",
      ink: "#657b83",
      contrast: 0,
      semanticColors: { diffAdded: "#859900", diffRemoved: "#dc322f", skill: "#d33682" },
    },
    dark: {
      accent: "#d30102",
      surface: "#002b36",
      ink: "#839496",
      contrast: 0,
      semanticColors: { diffAdded: "#859900", diffRemoved: "#dc322f", skill: "#d33682" },
    },
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    dark: {
      accent: "#3d59a1",
      surface: "#1a1b26",
      ink: "#a9b1d6",
      contrast: 0,
      semanticColors: { diffAdded: "#449dab", diffRemoved: "#914c54", skill: "#9d7cd8" },
    },
  },
]
