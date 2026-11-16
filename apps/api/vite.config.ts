import { cloudflare } from "@cloudflare/vite-plugin"
import agents from "agents/vite"
import { defineConfig } from "vite"

const config = defineConfig(({ command }) => ({
  // A build is always closed, including a build with a development mode or NODE_ENV.
  define: { __VEX_LOCAL_DEV__: JSON.stringify(command === "serve") },
  plugins: [
    // TC39 decorator transform for `@callable()` on the Durable Object classes.
    agents(),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
  ],
}))

export default config
