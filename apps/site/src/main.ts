import "./style.css"
import { siteAnalyticsSession, startSiteAnalytics, trackSiteAction } from "./analytics"
import { startHero } from "./hero"

const root = document.documentElement

root.classList.add("js")

const appLink = document.querySelector<HTMLAnchorElement>("[data-app-link]")

if (appLink) {
  const openAppForSession = async () => {
    const app = new URL("/", appLink.href)
    const probe = new URL("/auth/landing-session", app)
    const session = await fetch(probe, {
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    })

    if (session.status !== 204) return

    appLink.href = app.href
    appLink.textContent = "open app"
    window.location.replace(app.href)
  }

  void openAppForSession().catch(() => {
    // Keep the waitlist and sign-in link available if the app cannot answer.
  })
}

void startSiteAnalytics().catch(() => console.warn("posthog could not start"))

const mark = document.querySelector<HTMLElement>("[data-mark]")
const hero = mark ? startHero(mark) : null

const form = document.querySelector<HTMLFormElement>("[data-waitlist]")
const status = form?.querySelector<HTMLElement>(".status")
const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
const email = form?.querySelector<HTMLInputElement>("#email")

if (form && status && button && email) {
  status.tabIndex = -1

  const syncMark = () => {
    const state = form.dataset.state

    hero?.setMetal(document.activeElement === email || state === "sending")
  }

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()

    if (button.getAttribute("aria-disabled") === "true") return

    const data = new FormData(form)

    trackSiteAction("waitlist_submitted")

    button.setAttribute("aria-disabled", "true")
    email.readOnly = true
    form.dataset.state = "sending"
    status.textContent = "joining…"
    syncMark()

    try {
      const response = await fetch(form.action, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          email: data.get("email"),
          hp_note: data.get("hp_note"),
          analytics_session: siteAnalyticsSession(),
        }),
      })
      const body: unknown = await response.json()

      if (
        response.ok &&
        typeof body === "object" &&
        body !== null &&
        "ok" in body &&
        body.ok === true
      ) {
        const focusWasInForm = form.contains(document.activeElement)

        form.dataset.state = "done"
        status.textContent = "you’re on the list. see you soon."
        form.reset()

        if (focusWasInForm) status.focus({ preventScroll: true })
      } else {
        trackSiteAction("waitlist_failed")
        form.dataset.state = "error"
        status.textContent =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "that didn’t work. please try again."
      }
    } catch {
      trackSiteAction("waitlist_failed")
      form.dataset.state = "error"
      status.textContent = "that didn’t work. please try again."
    } finally {
      button.removeAttribute("aria-disabled")
      email.readOnly = false
    }

    syncMark()
  }

  email.addEventListener("focus", syncMark)
  email.addEventListener("focus", () => trackSiteAction("waitlist_started"), { once: true })
  email.addEventListener("blur", syncMark)
  form.addEventListener("submit", (event) => {
    void submit(event)
  })
}
