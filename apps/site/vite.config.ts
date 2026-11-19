import { defineConfig } from "vite"

export default defineConfig({
  build: {
    rolldownOptions: {
      input: ["index.html", "about.html", "privacy.html"],
    },
  },
})
