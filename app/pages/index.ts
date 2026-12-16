import { island, useHead, useRequestURL } from "@hamur/adapter-html"
import pkg from "../../package.json"
import { FRAMEWORKS, frameworkOf } from "../../shared/frameworks.ts"
import Workbench from "../islands/Workbench.ts"
import { applySavedSizes } from "../workbench/layout.ts"

export const meta = { hydrate: "islands" }

export default function Play(): string {
  const { framework, note } = frameworkOf(useRequestURL().searchParams.get("framework"))
  useHead({
    title: "Hamur playground",
    meta: [
      {
        name: "description",
        content:
          "Write a Hamur app in the browser: the files, an editor, hamur dev in a runtime of its own, and its preview.",
      },
    ],
    link: [{ rel: "preload", as: "fetch", crossorigin: "anonymous", href: `/base/${framework}.json` }],
    script: [{ innerHTML: applySavedSizes }],
  })
  return `<noscript><p class="mx-auto my-12 max-w-xl px-4">The playground runs Bun and hamur dev inside this page, which needs JavaScript. The Hamur docs are at <a href="https://hamur.dev">hamur.dev</a>.</p></noscript>
${island(Workbench, { version: pkg.dependencies.hamur, frameworks: [...FRAMEWORKS], framework, notes: note ? [note] : [] })}`
}
