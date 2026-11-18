import "./style.css"

document.documentElement.classList.add("js")
const hero = document.querySelector<HTMLElement>(".t-stagger")

requestAnimationFrame(() => hero?.classList.add("is-shown"))

void import("./orb").then(({ startOrb }) => startOrb()).catch(() => {})

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)")
let loadingMetal = false
const loadMetal = () => {
  if (reducedMotion.matches || loadingMetal) return

  loadingMetal = true
  void import("./metal")
    .then(({ startMetal }) => {
      if (reducedMotion.matches) {
        loadingMetal = false

        return
      }

      reducedMotion.removeEventListener("change", loadMetal)
      startMetal()
    })
    .catch(() => {})
}

reducedMotion.addEventListener("change", loadMetal)
loadMetal()
