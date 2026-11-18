import "./style.css"

document.documentElement.classList.add("js")
const hero = document.querySelector<HTMLElement>(".t-stagger")

requestAnimationFrame(() => hero?.classList.add("is-shown"))

void import("./orb").then(({ startOrb }) => startOrb()).catch(() => {})
