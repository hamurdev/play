/** Directories of a project that are made, never written by hand (`.data` is hamur dev's storage): the file tree hides them. */
export const GENERATED_DIRS = ["node_modules", ".hamur", ".output", ".data"] as const

export const LOCKFILES = ["bun.lock", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"] as const

export const LONG_LINK = 8000

export function isShown(path: string): boolean {
  return path
    .split("/")
    .every((segment) => segment !== ".git" && !(GENERATED_DIRS as readonly string[]).includes(segment))
}

/** A share link's files on top of the base project; a `null` for a file the base project does not have is skipped. */
export function applyLink(
  base: Record<string, string>,
  link: Record<string, string | null>,
): { files: Record<string, string>; skipped: string[] } {
  const files = { ...base }
  const skipped: string[] = []
  for (const [path, text] of Object.entries(link)) {
    if (text !== null) files[path] = text
    else if (path in files) delete files[path]
    else skipped.push(path)
  }
  return { files, skipped: skipped.sort() }
}

/** The files a share link carries: what differs from the base project, less the lockfiles and the files that are not UTF-8. */
export function linkFiles(
  base: Record<string, string>,
  project: ReadonlyMap<string, string>,
  binary: ReadonlySet<string> = new Set(),
): { files: Record<string, string | null>; leftOut: string[] } {
  const files: Record<string, string | null> = {}
  const leftOut: string[] = []
  for (const path of [...project.keys(), ...binary].sort()) {
    if (!isShown(path)) continue
    const name = path.slice(path.lastIndexOf("/") + 1)
    if ((LOCKFILES as readonly string[]).includes(name)) {
      if (path in base) continue
      leftOut.push(`${path} (lockfile)`)
      continue
    }
    const text = project.get(path)
    if (text === undefined) leftOut.push(`${path} (binary)`)
    else if (base[path] !== text) files[path] = text
  }
  for (const path of Object.keys(base).sort())
    if (isShown(path) && !project.has(path) && !binary.has(path)) files[path] = null
  return { files, leftOut }
}

export const leftOutLine = (leftOut: readonly string[]): string => `Left out of the link: ${leftOut.join(", ")}`

export const longLinkLine = (length: number): string =>
  `This link is ${length.toLocaleString("en-US")} characters; GitHub and most chats cut links longer than ${LONG_LINK.toLocaleString("en-US")}.`

/** The tabs a link opens: its `open`, else the files it adds or changes in path order, else the base project's index page. */
export function tabsToOpen(
  open: readonly string[] | undefined,
  link: Record<string, string | null>,
  files: Record<string, string>,
): string[] {
  const exist = (path: string) => path in files
  if (open?.length) return open.filter(exist)
  const changed = Object.keys(link)
    .filter((path) => link[path] !== null)
    .sort()
  if (changed.length) return changed
  const index = Object.keys(files)
    .sort()
    .find((path) => /^app\/pages\/index\.[a-z]+$/.test(path))
  return index ? [index] : []
}

/** Whether a saved `package.json` asks for other packages than before, so the install must run again. */
export function dependenciesChanged(before: string, after: string): boolean {
  const read = (text: string) => {
    try {
      const pkg = JSON.parse(text) as Record<string, unknown>
      return JSON.stringify([sortedEntries(pkg.dependencies), sortedEntries(pkg.devDependencies)])
    } catch {
      return undefined
    }
  }
  const was = read(before)
  const is = read(after)
  return was === undefined || is === undefined ? before !== after : was !== is
}

const sortedEntries = (value: unknown): [string, unknown][] =>
  typeof value === "object" && value !== null ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)) : []

/** The name `highlight` of `hamur/markdown/highlight` takes for a file, by its extension. */
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase()
}
