/** What `hamur init` writes that a project in the browser has no use for. */
export const OMIT = ["test/", "AGENTS.md", "CLAUDE.md", ".vscode/"] as const

export const isOmitted = (path: string): boolean =>
  OMIT.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry))

/** The `hamur` that `package.json` pins; refused unless it is one exact release. */
export function pinnedHamur(pkg: { dependencies?: Record<string, string> }): string {
  const pinned = pkg.dependencies?.hamur ?? ""
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pinned))
    throw new Error(`package.json pins hamur at "${pinned}"; the playground runs one exact release`)
  return pinned
}

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const

/** `package.json` with `hamur` and every `@hamur/*` it lists at exactly `version`, where `hamur init` may have written a range. */
export function pinHamur(text: string, version: string): string {
  const pkg = JSON.parse(text) as Record<string, unknown>
  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = pkg[field] as Record<string, string> | undefined
    if (!dependencies) continue
    for (const name of Object.keys(dependencies))
      if (name === "hamur" || name.startsWith("@hamur/")) dependencies[name] = version
  }
  return JSON.stringify(pkg, null, 2) + "\n"
}

/** The files of the app `hamur init` wrote in `dir`, less `OMIT`, as `{ "<path>": "<text>" }` in path order. */
export async function readBase(dir: string): Promise<Record<string, string>> {
  const paths: string[] = []
  for await (const path of new Bun.Glob("**/*").scan({ cwd: dir, dot: true, onlyFiles: true }))
    if (!isOmitted(path)) paths.push(path)
  const files: Record<string, string> = {}
  for (const path of paths.sort()) files[path] = await Bun.file(`${dir}/${path}`).text()
  return files
}
