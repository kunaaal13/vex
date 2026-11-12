// Puts the saved theme on <html> before the first paint (mirrors readTheme in shared/lib/theme.ts).
try {
  var theme = localStorage.getItem("kriyabot-theme")

  if (theme === "light" || theme === "dark") document.documentElement.classList.add(theme)
} catch {
  // Storage blocked: follow the system.
}
