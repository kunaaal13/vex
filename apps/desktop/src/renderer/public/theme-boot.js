// Puts the saved theme on <html> before the first paint (mirrors readTheme in shared/lib/theme.ts),
// and the saved colour theme's tokens for the variant on screen (written by chooseColors).
try {
  var theme = localStorage.getItem("kriyabot-theme")

  if (theme === "light" || theme === "dark") document.documentElement.classList.add(theme)

  var dark =
    theme === "dark" ||
    (theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches)

  var saved = JSON.parse(localStorage.getItem("kriyabot-theme-variables") || "null")
  var variables = saved && saved[dark ? "dark" : "light"]

  if (variables) {
    for (var name in variables) document.documentElement.style.setProperty(name, variables[name])
  }
} catch {
  // Storage blocked or unreadable: follow the system with the default colours.
}
