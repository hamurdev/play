export interface Workspace {
  /** Folders relative to the project, `""` for the root, in path order. */
  apps: string[]
  /** Members with a hamur.config file that are not apps. */
  layers: string[]
  notes: string[]
}

export const CONFIG_FILES = ["hamur.config.ts", "hamur.config.mts", "hamur.config.js", "hamur.config.mjs"] as const

const DEV_SCRIPT = /^hamur dev(\s|$)/
const GLOB = /[*?[\]{}!]/

type PackageJson = Record<string, unknown>

/** The `package.json` of a folder (`""` for the root), parsed; undefined when there is none or it is not a JSON object. */
export function packageOf(files: Record<string, string>, folder: string): PackageJson | undefined {
  const text = files[folder ? `${folder}/package.json` : "package.json"]
  if (text === undefined) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as PackageJson) : undefined
  } catch {
    return undefined
  }
}

/** The folders the root `package.json`'s `workspaces` names that hold a `package.json`, in path order; undefined with no `workspaces`. */
export function workspaceMembers(files: Record<string, string>): { members: string[]; notes: string[] } | undefined {
  const field = packageOf(files, "")?.workspaces
  const patterns = Array.isArray(field)
    ? field
    : typeof field === "object" && field !== null && Array.isArray((field as { packages?: unknown }).packages)
      ? (field as { packages: unknown[] }).packages
      : undefined
  if (!patterns) return undefined
  const folders = new Set<string>()
  for (const path of Object.keys(files))
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) folders.add(path.slice(0, at))
  const notes: string[] = []
  const added = new Set<string>()
  const removed = new Set<string>()
  for (const pattern of patterns) {
    if (typeof pattern !== "string") continue
    const negated = pattern.startsWith("!")
    const segments = pattern
      .slice(negated ? 1 : 0)
      .replace(/^(\.\/)+/, "")
      .replace(/\/+$/, "")
      .split("/")
    if (segments.some((segment) => segment === "" || (segment !== "*" && GLOB.test(segment)))) {
      notes.push(`workspaces: "${pattern}" is not read by the playground; list folders or "<dir>/*".`)
      continue
    }
    for (const folder of folders) {
      const parts = folder.split("/")
      if (parts.length === segments.length && segments.every((segment, at) => segment === "*" || segment === parts[at]))
        (negated ? removed : added).add(folder)
    }
  }
  const members = [...added].filter((folder) => !removed.has(folder) && `${folder}/package.json` in files).sort()
  return { members, notes }
}

const hasConfig = (files: Record<string, string>, folder: string) =>
  CONFIG_FILES.some((name) => (folder ? `${folder}/${name}` : name) in files)

const isApp = (files: Record<string, string>, folder: string) => {
  const scripts = packageOf(files, folder)?.scripts
  const dev = typeof scripts === "object" && scripts !== null ? (scripts as Record<string, unknown>).dev : undefined
  return hasConfig(files, folder) && typeof dev === "string" && DEV_SCRIPT.test(dev)
}

/** The apps and layer packages of a Bun workspace; a project with no `workspaces` is one app at its root. */
export function readWorkspace(files: Record<string, string>): Workspace {
  const read = workspaceMembers(files)
  if (!read) return { apps: [""], layers: [], notes: [] }
  const apps = ["", ...read.members].filter((folder) => isApp(files, folder))
  const layers = read.members.filter((folder) => !apps.includes(folder) && hasConfig(files, folder))
  return { apps, layers, notes: read.notes }
}

/** What npm prints when it refuses a `workspace:` range, and the line the playground adds under it. */
export const WORKSPACE_RANGE_REFUSED = 'Unsupported URL Type "workspace:"'
export const WORKSPACE_RANGE_HINT =
  'The playground installs with npm, which does not read "workspace:" ranges; use "file:<path>".'

export const notAnApp = (app: string, first: string): string =>
  `${app} is not an app of this workspace; running ${first || "the project"}.`

/** The `<name>` of the first `@hamur/adapter-<name>` a `package.json` depends on. */
export function adapterOf(pkg: PackageJson | undefined): string | undefined {
  for (const field of ["dependencies", "devDependencies"]) {
    const deps = pkg?.[field]
    if (typeof deps !== "object" || deps === null) continue
    const name = Object.keys(deps).find((key) => key.startsWith("@hamur/adapter-"))
    if (name) return name.slice("@hamur/adapter-".length)
  }
  return undefined
}

/** The framework of a workspace app: the adapter of its `package.json`, else of the root's, else `html`. */
export function appFramework(files: Record<string, string>, app: string): string {
  return adapterOf(packageOf(files, app)) ?? adapterOf(packageOf(files, "")) ?? "html"
}

/** The framework of a project: the adapter of its `package.json`, else of its first workspace app's, else `html`. */
export function projectFramework(files: Record<string, string>): string {
  const own = adapterOf(packageOf(files, ""))
  if (own) return own
  const app = readWorkspace(files).apps.find((folder) => folder !== "")
  return (app === undefined ? undefined : adapterOf(packageOf(files, app))) ?? "html"
}
