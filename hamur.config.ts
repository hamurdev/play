import icon from "@hamur/icon"
import tailwind from "@hamur/tailwind"
import { defineConfig } from "hamur"
import { PREVIEW_HOST } from "./shared/preview.ts"

const ISOLATED = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
}

export default defineConfig({
  framework: "html",
  islands: true,
  modules: [tailwind, icon],
  icon: { serverBundle: { collections: ["lucide"] } },
  routeRules: {
    // A preview origin is framed by the page and sets its own headers in server/preview.ts.
    "/**": [
      {
        when: { missing: [{ type: "host", value: PREVIEW_HOST }] },
        headers: { ...ISOLATED, "x-frame-options": "SAMEORIGIN" },
      },
    ],
    // The platform serves public files under unconditional rules only; a worker of the page needs COEP of its own.
    "/assets/**": { headers: ISOLATED },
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
