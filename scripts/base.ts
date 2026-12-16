/** What `hamur init` writes that a project in the browser has no use for. */
export const OMIT = ["test/", "AGENTS.md", "CLAUDE.md", ".vscode/"] as const

export const isOmitted = (path: string): boolean =>
  OMIT.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry))

/** The files of the app `hamur init` wrote in `dir`, less `OMIT`, as `{ "<path>": "<text>" }` in path order. */
export async function readBase(dir: string): Promise<Record<string, string>> {
  const paths: string[] = []
  for await (const path of new Bun.Glob("**/*").scan({ cwd: dir, dot: true, onlyFiles: true }))
    if (!isOmitted(path)) paths.push(path)
  const files: Record<string, string> = {}
  for (const path of paths.sort()) files[path] = await Bun.file(`${dir}/${path}`).text()
  return files
}
