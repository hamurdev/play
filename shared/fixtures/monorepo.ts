/** The `package.json` and `hamur.config.ts` files of `examples/monorepo` of productdevbook/hamur at v0.3.0. */
export const MONOREPO: Record<string, string> = {
  "apps/admin/hamur.config.ts":
    'import { defineConfig } from "hamur"\nimport seo from "@hamur/seo"\nimport base from "@acme/base"\nimport theme from "./layers/theme/hamur.config.ts"\n\nexport default defineConfig(() => ({\n  framework: "html",\n  use: [theme(), base(), seo({ robots: { groups: [{ userAgent: "*", disallow: ["/"] }] } })],\n}))\n',
  "apps/admin/layers/theme/hamur.config.ts":
    'import { defineConfig } from "hamur"\n\nexport default defineConfig(() => ({}))\n',
  "apps/admin/package.json":
    '{\n  "name": "@acme/admin",\n  "private": true,\n  "type": "module",\n  "imports": {\n    "#app/*": "./app/*"\n  },\n  "scripts": {\n    "dev": "hamur dev --port 3001",\n    "build": "hamur build",\n    "preview": "hamur preview --port 3001",\n    "typecheck": "hamur typegen && tsc --noEmit"\n  },\n  "dependencies": {\n    "@acme/base": "workspace:*"\n  }\n}\n',
  "apps/web/hamur.config.ts":
    'import { defineConfig } from "hamur"\nimport base from "@acme/base"\n\nexport default defineConfig(() => ({\n  framework: "html",\n  use: [base()],\n}))\n',
  "apps/web/package.json":
    '{\n  "name": "@acme/web",\n  "private": true,\n  "type": "module",\n  "imports": {\n    "#app/*": "./app/*"\n  },\n  "scripts": {\n    "dev": "hamur dev",\n    "build": "hamur build",\n    "preview": "hamur preview",\n    "typecheck": "hamur typegen && tsc --noEmit"\n  },\n  "dependencies": {\n    "@acme/base": "workspace:*"\n  }\n}\n',
  "package.json":
    '{\n  "name": "monorepo",\n  "private": true,\n  "type": "module",\n  "workspaces": [\n    "packages/*",\n    "apps/*"\n  ],\n  "scripts": {\n    "build": "cd apps/web && hamur build && cd ../admin && hamur build"\n  },\n  "dependencies": {\n    "@hamur/adapter-html": "0.3.0",\n    "@hamur/seo": "0.3.0",\n    "hamur": "0.3.0"\n  },\n  "devDependencies": {\n    "@types/bun": "^1.4.5",\n    "typescript": "^7.0.2"\n  }\n}\n',
  "packages/base/hamur.config.ts":
    'import { defineConfig } from "hamur"\nimport seo from "@hamur/seo"\n\nexport default defineConfig(() => ({\n  use: [\n    seo({\n      robots: { groups: [{ userAgent: "*", disallow: ["/drafts/"] }] },\n      sitemap: false,\n    }),\n  ],\n}))\n',
  "packages/base/package.json":
    '{\n  "name": "@acme/base",\n  "private": true,\n  "type": "module",\n  "exports": {\n    ".": "./hamur.config.ts",\n    "./app/*": "./app/*"\n  },\n  "imports": {\n    "#app/*": "./app/*"\n  }\n}\n',
}
