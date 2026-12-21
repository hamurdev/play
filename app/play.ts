import { island, useHead, useSeoMeta } from "@hamur/adapter-html"
import { useSchemaOrg } from "@hamur/seo/html"
import { defineSoftwareApp } from "@hamur/seo/schema"
import pkg from "../package.json"
import list from "../shared/examples.json"
import type { ExampleList } from "../shared/examples.ts"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import type { GitHubSource } from "../shared/github.ts"
import { DESCRIPTION } from "../shared/site.ts"
import Workbench from "./islands/Workbench.ts"
import { applySavedSizes } from "./workbench/layout.ts"

const HOME = { title: "Run a Hamur app in your browser", description: DESCRIPTION }

function importMeta({ owner, repo, dir }: GitHubSource) {
  const name = [owner, repo, dir].filter(Boolean).join("/")
  return { title: name, description: `Run ${name} from GitHub in the browser, edit it and share it with a link.` }
}

/** The playground page: its head and the island, on a base project or, with `github`, on an import. */
export function playPage({
  framework,
  notes,
  github,
}: {
  framework: string
  notes: string[]
  github?: GitHubSource
}): string {
  const { title, description } = github ? importMeta(github) : HOME
  useSeoMeta({ title, description, ogTitle: title, ogDescription: description })
  if (!github)
    useSchemaOrg(
      defineSoftwareApp({
        name: "Hamur Playground",
        description,
        url: "/",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Any",
        offers: { price: 0, priceCurrency: "USD" },
      }),
    )
  useHead({
    link: [
      { rel: "help", href: "/llms.txt" },
      ...(github ? [] : [{ rel: "preload", as: "fetch", crossorigin: "anonymous", href: `/base/${framework}.json` }]),
    ],
    script: [{ innerHTML: applySavedSizes }],
  })
  return `<noscript><p class="mx-auto my-12 max-w-xl px-4">The playground runs Bun and hamur dev inside this page, which needs JavaScript. The Hamur docs are at <a href="https://hamur.dev">hamur.dev</a>. To make a link to an app without a browser, read <a href="/llms.txt">llms.txt</a>.</p></noscript>
${island(Workbench, {
  version: pkg.dependencies.hamur,
  frameworks: [...FRAMEWORKS],
  framework,
  examples: (list as ExampleList).examples,
  notes,
  ...(github ? { github } : {}),
})}`
}
