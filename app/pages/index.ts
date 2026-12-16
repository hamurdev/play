import { island, useHead } from "@hamur/adapter-html"
import pkg from "../../package.json"
import { FRAMEWORKS } from "../../frameworks.ts"
import Workbench from "../islands/Workbench.ts"

export const meta = { hydrate: "islands" }

export default function Play(): string {
  useHead({
    title: "Hamur playground",
    meta: [
      {
        name: "description",
        content:
          "Write a Hamur app in the browser: the files, an editor, hamur dev in a runtime of its own, and its preview.",
      },
    ],
    link: [
      { rel: "help", href: "/llms.txt" },
      { rel: "stylesheet", href: "/play.css" },
    ],
  })
  return `<noscript><p class="play-noscript">The playground runs Bun and hamur dev inside this page, which needs JavaScript. The Hamur docs are at <a href="https://hamur.dev">hamur.dev</a>.</p></noscript>
${island(Workbench, { version: pkg.dependencies.hamur, frameworks: [...FRAMEWORKS] })}`
}
