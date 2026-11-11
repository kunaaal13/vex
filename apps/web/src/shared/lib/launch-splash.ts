/**
 * iOS launch screens for the installed app: the Sidekick on the app background, one image per
 * screen size and colour scheme (`public/splash/`). iOS picks the one whose media query matches;
 * a device not listed starts on a plain white screen.
 */

/** Portrait screens: CSS width × height and pixel ratio. */
const SCREENS: readonly [width: number, height: number, ratio: number][] = [
  [440, 956, 3],
  [430, 932, 3],
  [402, 874, 3],
  [393, 852, 3],
  [428, 926, 3],
  [390, 844, 3],
  [375, 812, 3],
  [414, 896, 3],
  [414, 896, 2],
  [375, 667, 2],
  [1024, 1366, 2],
  [834, 1194, 2],
  [820, 1180, 2],
  [810, 1080, 2],
  [744, 1133, 2],
]

/** `<link rel="apple-touch-startup-image">` entries for the root route's head. */
export const LAUNCH_SPLASH_LINKS = SCREENS.flatMap(([width, height, ratio]) =>
  (["light", "dark"] as const).map((scheme) => ({
    rel: "apple-touch-startup-image",
    media: `screen and (device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`,
    href: `/splash/splash-${width * ratio}x${height * ratio}-${scheme}.png`,
  })),
)
