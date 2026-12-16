import { defineConfig } from "hamur"

export default defineConfig({
  framework: "html",
  islands: true,
  routeRules: {
    "/**": {
      headers: {
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "require-corp",
        "x-frame-options": "SAMEORIGIN",
      },
    },
  },
  // The preview origins are framed by the page; the page keeps the header through its route rule.
  server: { securityHeaders: { "x-frame-options": false } },
  cloudflare: { runWorkerFirst: ["/sw.js"] },
  hooks: {
    "prepare:types": (contexts) => {
      for (const context of [contexts.app, contexts.server, contexts.shared]) {
        context.exclude = [...(context.exclude ?? []), "../**/*.test.ts"]
        context.compilerOptions.resolveJsonModule = true
      }
    },
  },
})
