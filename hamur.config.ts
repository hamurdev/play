import fonts from "@hamur/fonts"
import icon from "@hamur/icon"
import seo from "@hamur/seo"
import tailwind from "@hamur/tailwind"
import { defineConfig } from "hamur"
import { PREVIEW_HOST } from "./shared/preview.ts"
import { DESCRIPTION } from "./shared/site.ts"

const ISOLATED = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
}

export default defineConfig(() => ({
  framework: "html",
  islands: true,
  use: [
    tailwind(),
    icon({ serverBundle: { collections: ["lucide"] } }),
    fonts({
      families: [
        { name: "Inter", provider: "npm", weights: ["100 900"] },
        { name: "Paper Mono", src: "app/assets/fonts/paper-mono.woff2", weights: ["400 600"] },
      ],
      throwOnError: true,
    }),
    seo({
      // A crawler robots.txt turns away never reads a page's noindex, nor the image a shared import link shows.
      robots: { fromRules: false },
      schemaOrg: {
        identity: {
          "@type": "Organization",
          name: "Hamur",
          url: "https://hamur.dev",
          logo: "https://hamur.dev/icon-512.png",
          sameAs: ["https://github.com/productdevbook/hamur"],
        },
      },
    }),
  ],
  site: {
    url: "https://play.hamur.dev",
    name: "Hamur Playground",
    description: DESCRIPTION,
  },
  app: {
    head: {
      htmlAttrs: { lang: "en" },
      templateParams: { separator: "·" },
      meta: [
        { name: "theme-color", content: "#ffffff", media: "(prefers-color-scheme: light)" },
        { name: "theme-color", content: "#0a0a0a", media: "(prefers-color-scheme: dark)" },
      ],
    },
    manifest: {
      short_name: "Hamur Play",
      display: "standalone",
      background_color: "#111111",
      theme_color: "#111111",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    },
  },
  routeRules: {
    // A preview origin is framed by the page and sets its own headers in server/preview.ts.
    "/**": [
      {
        when: { missing: [{ type: "host", value: PREVIEW_HOST }] },
        headers: { ...ISOLATED, "x-frame-options": "SAMEORIGIN" },
      },
    ],
    // Any public repository has an import page; only the playground itself belongs in search.
    "/github/**": { noindex: true },
    // The platform serves public files under unconditional rules only; a worker of the page needs COEP of its own.
    "/assets/**": { headers: ISOLATED },
    "/_hamur/**": { headers: ISOLATED },
  },
  // The preview origins are framed by the page; the page keeps the header through its route rule.
  server: { securityHeaders: { "x-frame-options": false } },
  cloudflare: { runWorkerFirst: ["/sw.js", "/llms.txt"] },
  hooks: {
    "prepare:types": (contexts) => {
      for (const context of [contexts.app, contexts.server, contexts.shared]) {
        context.exclude = [...(context.exclude ?? []), "../**/*.test.ts"]
        context.compilerOptions.resolveJsonModule = true
      }
    },
  },
}))
