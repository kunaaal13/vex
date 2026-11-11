import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import agents from "agents/vite"
import { defineConfig } from "vite"

const config = defineConfig({
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  // A Cloudflare quick tunnel serves the dev app over HTTPS, for testing the installed app on a phone.
  server: { allowedHosts: [".trycloudflare.com"] },
  // Bundled up front: found mid-session, Vite re-bundles and the page loads two copies of React.
  optimizeDeps: {
    include: [
      "lexical",
      "@lexical/react/LexicalComposer",
      "@lexical/react/LexicalComposerContext",
      "@lexical/react/LexicalContentEditable",
      "@lexical/react/LexicalEditorRefPlugin",
      "@lexical/react/LexicalErrorBoundary",
      "@lexical/react/LexicalHistoryPlugin",
      "@lexical/react/LexicalOnChangePlugin",
      "@lexical/react/LexicalPlainTextPlugin",
      "@lexical/react/LexicalTypeaheadMenuPlugin",
    ],
  },
  plugins: [
    devtools(),
    // TC39 decorator transform for `@callable()` on the Durable Object classes.
    agents(),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
