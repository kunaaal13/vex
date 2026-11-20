/** The desktop app's page: Vex's UI, served from `app://vex` by the main process. */
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@/app/styles/index.css"

import { QuitConfirmation } from "./app/layout/quit-confirmation"
import { getRouter } from "./router"
import { registerPwa } from "./shared/lib/pwa"

void registerPwa()

const router = getRouter()
const root = document.getElementById("root")

if (root) {
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
      {/* Outside the router, so a page that failed to load still answers a quit. */}
      <QuitConfirmation />
    </StrictMode>,
  )
}
