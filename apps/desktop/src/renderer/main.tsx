/** The desktop app's page: Kriya's UI, served from `app://kriyabot` by the main process. */
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@/app/styles/index.css"

import { getRouter } from "./router"

const router = getRouter()
const root = document.getElementById("root")

if (root) {
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
}
