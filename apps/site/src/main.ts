import "./style.css"

const root = document.documentElement

root.classList.add("js")

const mark = document.querySelector<HTMLElement>("[data-mark]")
const drawOrb = async (host: HTMLElement) => {
  const { startOrb } = await import("./orb")

  if (startOrb(host)) host.classList.add("is-live")
}

if (mark) {
  const host = mark

  void import("./mark")
    .then(({ startMark }) => {
      const applied = startMark(host, { onFail: () => void drawOrb(host) })

      if (applied) host.classList.add("is-live")
      else void drawOrb(host)
    })
    .catch(() => void drawOrb(host))
}

const form = document.querySelector<HTMLFormElement>("[data-waitlist]")
const status = form?.querySelector<HTMLElement>(".status")
const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
const email = form?.querySelector<HTMLInputElement>("#email")

if (form && status && button && email) {
  const submit = async (event: SubmitEvent) => {
    event.preventDefault()

    if (button.getAttribute("aria-disabled") === "true") return

    const data = new FormData(form)

    button.setAttribute("aria-disabled", "true")
    email.readOnly = true
    form.dataset.state = "sending"
    status.textContent = "joining…"

    try {
      const response = await fetch(form.action, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ email: data.get("email"), hp_note: data.get("hp_note") }),
      })
      const body: unknown = await response.json()

      if (
        response.ok &&
        typeof body === "object" &&
        body !== null &&
        "ok" in body &&
        body.ok === true
      ) {
        form.dataset.state = "done"
        status.textContent = "you’re on the list. see you soon."
        form.reset()
      } else {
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
      form.dataset.state = "error"
      status.textContent = "that didn’t work. please try again."
    } finally {
      button.removeAttribute("aria-disabled")
      email.readOnly = false
    }
  }

  form.addEventListener("submit", (event) => {
    void submit(event)
  })
}
