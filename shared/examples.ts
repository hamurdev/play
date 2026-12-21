import type { BootStep } from "./boot.ts"
import { isFramework } from "./frameworks.ts"
import { packageOf, projectFramework, readWorkspace, workspaceMembers } from "./workspace.ts"

export interface Example {
  /** The folder under `examples/`. */
  name: string
  /** The adapter's name, as for an import. */
  framework: string
  /** One sentence of plain text; `""` when there is none. */
  description: string
  url: string
  source: string
  /** The workspace apps, when the folder is a workspace. */
  apps?: string[]
  /** Set when it does not run in the playground. */
  why?: string
}

export interface ExampleList {
  version: string
  commit: string
  examples: Example[]
}

/** The packages that need what the in-browser Bun does not have, and what that is. */
export const NOT_IN_BROWSER: Record<string, string> = {
  "@hamur/content": "Bun.markdown",
  "@hamur/image": "Bun.Image",
  "@hamur/pwa": "Bun.Image",
}

/** The examples a CI run saw fail: the boot step each stopped at and the first line of the error Output showed. */
export const FAILS: Record<string, { step: BootStep; line: string }> = {}

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]

export const whyNot = {
  noPackage: () => "Its apps have no package.json of their own; they run inside the hamur repository's workspace.",
  framework: (framework: string) => `The playground does not run ${framework} yet.`,
  needs: (what: string) => `Needs ${what}, which the in-browser Bun does not have.`,
  fails: (step: BootStep, line: string) => `Stops at the ${step} step in the playground: ${line}`,
}

function needed(files: Record<string, string>): string | undefined {
  const names = new Set<string>()
  for (const path of Object.keys(files)) {
    if (path !== "package.json" && !path.endsWith("/package.json")) continue
    const pkg = packageOf(files, path.slice(0, -"package.json".length).replace(/\/$/, ""))
    for (const field of DEPENDENCY_FIELDS) {
      const deps = pkg?.[field]
      if (typeof deps === "object" && deps !== null) for (const name of Object.keys(deps)) names.add(name)
    }
  }
  return Object.entries(NOT_IN_BROWSER).find(([name]) => names.has(name))?.[1]
}

/** Markdown with code spans, links and emphasis reduced to their text. */
function plainText(markdown: string): string {
  const code: string[] = []
  return markdown
    .replace(/(`+)(.+?)\1/g, (_, __, text: string) => `\0${code.push(text.trim()) - 1}\0`)
    .replace(/!\[[^\]]*\](\([^)]*\)|\[[^\]]*\])/g, "")
    .replace(/\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_(?!\s)([^_]+?)_(?!\w)/g, "$1")
    .replace(/\0(\d+)\0/g, (_, at: string) => code[Number(at)]!)
    .replace(/\s+/g, " ")
    .trim()
}

const NOT_PROSE = /^(#|\||>|<|[-*+] |\d+\. |!\[|\[!\[)/

function firstParagraph(readme: string): string {
  const lines = readme.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, "").split(/\r?\n/)
  const heading = lines.findIndex((line) => line.startsWith("# "))
  if (heading === -1) return ""
  const blocks = lines
    .slice(heading + 1)
    .join("\n")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
  return blocks.find((block) => block !== "" && !NOT_PROSE.test(block)) ?? ""
}

function descriptionOf(files: Record<string, string>): string {
  const own = packageOf(files, "")?.description
  if (typeof own === "string" && own) return own
  const text = plainText(firstParagraph(files["README.md"] ?? ""))
  return /^.*?\.(?= |$)/.exec(text)?.[0] ?? text
}

function whyOf(name: string, framework: string, files: Record<string, string>): string | undefined {
  if (!("package.json" in files)) return whyNot.noPackage()
  if (!isFramework(framework)) return whyNot.framework(framework)
  const what = needed(files)
  if (what) return whyNot.needs(what)
  const failed = FAILS[name]
  return failed && whyNot.fails(failed.step, failed.line)
}

/**
 * The entry of the folder `examples/<name>` at the release's tag, from its `package.json` files, `README.md` and
 * `hamur.config` files, by their path from the folder.
 */
export function readExample(name: string, files: Record<string, string>, version: string): Example {
  const framework = projectFramework(files)
  const at = `tree/v${version}/examples/${name}`
  const why = whyOf(name, framework, files)
  return {
    name,
    framework,
    description: descriptionOf(files),
    url: `/github/productdevbook/hamur/${at}`,
    source: `https://github.com/productdevbook/hamur/${at}`,
    ...(workspaceMembers(files) ? { apps: readWorkspace(files).apps } : {}),
    ...(why ? { why } : {}),
  }
}
