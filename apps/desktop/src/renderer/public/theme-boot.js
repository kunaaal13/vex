// Puts the saved theme on <html> before the first paint (mirrors readTheme in shared/lib/theme.ts),
// and the saved colour theme's tokens for the variant on screen (written by chooseColors).
//
// Runs before any module, so it cannot import readWithLegacy: the pre-rename `kriyabot-*` names are
// read here directly. Without that a theme chosen after the rename would flash the old one on every
// launch, because the runtime would have moved the value to the new key after this had already run.
try {
  function stored(name) {
    var value = localStorage.getItem(name)

    if (value !== null) return value

    var legacy = localStorage.getItem("kriyabot-" + name.slice("vex-".length))

    if (legacy === null) return null

    // Copy it forward, so the next launch is a plain hit.
    try {
      localStorage.setItem(name, legacy)
    } catch {
      // Storage blocked or full: the old value still answers this launch.
    }

    return legacy
  }

  // Before sign-in the window follows the system, whatever was saved, so the saved theme is only
  // read for the pages behind it.
  var onSignIn = typeof location === "object" && location && location.pathname === "/sign-in"
  var theme = onSignIn ? null : stored("vex-theme")

  if (theme === "light" || theme === "dark") document.documentElement.classList.add(theme)

  var dark =
    theme === "dark" ||
    (theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches)

  // Older cached tokens may have removed or differently derived names. The runtime rebuilds this
  // cache from the saved colour theme on first launch after an upgrade.
  var saved = JSON.parse(localStorage.getItem("vex-theme-variables-v3") || "null")
  var variables = saved && saved[dark ? "dark" : "light"]

  if (variables) {
    for (var name in variables) document.documentElement.style.setProperty(name, variables[name])
  }
} catch {
  // Storage blocked or unreadable: follow the system with the default colours.
}
