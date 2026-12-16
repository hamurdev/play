import { BootError } from "./boot.ts"
import { checkLimits, isProjectPath, LinkError } from "./link.ts"
import { LOCKFILES } from "./project.ts"
import { CONFIG_FILES, packageOf, projectFramework, readWorkspace, workspaceMembers } from "./workspace.ts"

/** A folder of a public GitHub repository, at `ref` or, without it, at the default branch. */
export interface GitHubSource {
  owner: string
  repo: string
  ref?: string
  dir: string
}

/** What an import gives the page: the files of the folder, the commit they were read at and the framework they use. */
export interface Import {
  sha: string
  files: Record<string, string>
  framework: string
  /** `<file>: <name> <old range> → <new range or removed>` for each range the import changed. */
  changes: string[]
  /** `<path> (<why>)` for each path the import did not read. */
  leftOut: string[]
}

export const GITHUB_API = "https://api.github.com"
export const GITHUB_RAW = "https://raw.githubusercontent.com"

const GENERATED = ["node_modules", ".hamur", ".output"]
const NAME = /^[A-Za-z0-9._-]+$/
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
const LOCAL_RANGE = /^(workspace|link|file):/
const READS_AT_ONCE = 8

/** A failure of an import, which the status line shows in place of the `files` step. */
export class ImportError extends BootError {
  override name = "ImportError"
}

const where = ({ owner, repo }: GitHubSource) => `github.com/${owner}/${repo}`
const clock = (at: Date) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`

export const importError = {
  notPublic: (source: GitHubSource) => `${where(source)} is not a public repository`,
  noRef: (source: GitHubSource, ref: string) => `${where(source)} has no branch, tag or commit "${ref}"`,
  notDirectory: (source: GitHubSource, ref: string) => `${source.dir} is not a directory of ${where(source)} at ${ref}`,
  notApp: (source: GitHubSource) =>
    `${source.dir || where(source)} is not a Hamur app: it has no hamur.config.ts and no "hamur" in package.json`,
  rateLimited: (reset: Date) =>
    `GitHub allows 60 requests an hour without a sign-in; this browser can import again at ${clock(reset)}.`,
  failed: (source: GitHubSource, status: number) => `${where(source)} did not answer (${status}); reload to try again.`,
}

const decodeSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** The source of `/github/<owner>/<repo>/<dir>` or `/github/<owner>/<repo>/tree/<ref>/<dir>`; undefined for any other path. */
export function parseGitHubPath(pathname: string): GitHubSource | undefined {
  const parts = pathname.split("/").filter(Boolean).map(decodeSegment)
  if (parts[0] !== "github" || parts.length < 3) return undefined
  const [, owner, repo, ...rest] = parts as [string, string, string, ...string[]]
  if (!NAME.test(owner) || !NAME.test(repo)) return undefined
  const ref = rest[0] === "tree" && rest.length >= 2 ? rest[1] : undefined
  const dir = rest.slice(ref === undefined ? 0 : 2).join("/")
  if (dir && !isProjectPath(dir)) return undefined
  return ref === undefined ? { owner, repo, dir } : { owner, repo, ref, dir }
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/")

/** The page's path of an import at a commit, which reads the same tree on every load. */
export const importPathOf = ({ owner, repo, dir }: GitHubSource, sha: string): string =>
  `/github/${owner}/${repo}/tree/${encodeURIComponent(sha)}${dir ? `/${encodePath(dir)}` : ""}`

/** `<owner>/<repo>/<sha>/<dir>`, the import's part of its draft key. */
export const importKey = ({ owner, repo, dir }: GitHubSource, sha: string): string => `${owner}/${repo}/${sha}/${dir}`

export interface ImportOptions {
  /** The Hamur release the playground runs, which a local range of `hamur` or `@hamur/*` becomes. */
  version: string
  fetch?: (url: string, init: { signal?: AbortSignal }) => Promise<Response>
  signal?: AbortSignal
}

interface TreeEntry {
  path: string
  mode: string
  type: "blob" | "tree" | "commit"
  size?: number
}

/**
 * Reads a folder of a public repository with two API requests (the commit, then its tree) and its files from
 * raw.githubusercontent.com, leaves out what a project does not carry, and makes its local ranges install.
 */
export async function importRepository(source: GitHubSource, options: ImportOptions): Promise<Import> {
  const get = options.fetch ?? ((url, init) => fetch(url, init))
  const { signal } = options
  const api = (path: string) => `${GITHUB_API}/repos/${source.owner}/${source.repo}${path}`
  const ask = async (url: string) => {
    const response = await get(url, { signal })
    if ((response.status === 403 || response.status === 429) && response.headers.get("x-ratelimit-remaining") === "0")
      throw new ImportError(importError.rateLimited(resetOf(response)))
    return response
  }

  const ref = source.ref ?? "HEAD"
  const commit = await ask(api(`/commits/${encodeURIComponent(ref)}`))
  if (commit.status === 422) throw new ImportError(importError.noRef(source, ref))
  if (commit.status === 404) {
    const repository = await ask(api(""))
    throw new ImportError(repository.status === 404 ? importError.notPublic(source) : importError.noRef(source, ref))
  }
  if (!commit.ok) throw new ImportError(importError.failed(source, commit.status))
  const { sha, commit: body } = (await commit.json()) as { sha: string; commit: { tree: { sha: string } } }

  const tree = await ask(api(`/git/trees/${body.tree.sha}?recursive=1`))
  if (!tree.ok) throw new ImportError(importError.failed(source, tree.status))
  const entries = ((await tree.json()) as { tree: TreeEntry[] }).tree
  const { dir } = source
  if (dir && !entries.some((entry) => entry.type === "tree" && entry.path === dir))
    throw new ImportError(importError.notDirectory(source, source.ref ?? sha.slice(0, 7)))

  const prefix = dir ? `${dir}/` : ""
  const leftOut = new Set<string>()
  const wanted: string[] = []
  let bytes = 0
  for (const entry of entries) {
    if (entry.type === "tree" || !entry.path.startsWith(prefix)) continue
    const path = entry.path.slice(prefix.length)
    const segments = path.split("/")
    const generated = segments.findIndex((segment) => GENERATED.includes(segment))
    if (generated !== -1) leftOut.add(`${segments.slice(0, generated + 1).join("/")}/ (generated)`)
    else if ((LOCKFILES as readonly string[]).includes(segments.at(-1)!)) leftOut.add(`${path} (lockfile)`)
    else if (entry.type === "commit") leftOut.add(`${path} (submodule)`)
    else if (entry.mode === "120000") leftOut.add(`${path} (symlink)`)
    else {
      wanted.push(path)
      bytes += entry.size ?? 0
    }
  }
  try {
    checkLimits(wanted.length, bytes)
  } catch (error) {
    throw error instanceof LinkError ? new ImportError(error.message) : error
  }
  if (!wanted.includes("package.json") && !CONFIG_FILES.some((name) => wanted.includes(name)))
    throw new ImportError(importError.notApp(source))

  const read: Record<string, string> = {}
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let next = 0
  const reader = async () => {
    while (next < wanted.length) {
      const path = wanted[next++]!
      const response = await get(`${GITHUB_RAW}/${source.owner}/${source.repo}/${sha}/${encodePath(prefix + path)}`, {
        signal,
      })
      if (!response.ok) throw new ImportError(importError.failed(source, response.status))
      const data = await response.arrayBuffer()
      try {
        read[path] = decoder.decode(data)
      } catch {
        leftOut.add(`${path} (binary)`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, wanted.length) }, reader))
  const files = Object.fromEntries(
    Object.keys(read)
      .sort()
      .map((path) => [path, read[path]!]),
  )

  if (!isHamurApp(files)) throw new ImportError(importError.notApp(source))
  const ranged = rewriteRanges(files, options.version)
  return {
    sha,
    files: ranged.files,
    framework: projectFramework(ranged.files),
    changes: ranged.changes,
    leftOut: [...leftOut].sort(),
  }
}

function resetOf(response: Response): Date {
  const seconds = Number(response.headers.get("x-ratelimit-reset"))
  return new Date(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now() + 3_600_000)
}

/** A `hamur.config` file or `hamur` in the root `package.json`, or a workspace with an app. */
export function isHamurApp(files: Record<string, string>): boolean {
  if (CONFIG_FILES.some((name) => name in files)) return true
  const pkg = packageOf(files, "")
  for (const field of ["dependencies", "devDependencies"]) {
    const deps = pkg?.[field]
    if (typeof deps === "object" && deps !== null && "hamur" in deps) return true
  }
  return workspaceMembers(files) !== undefined && readWorkspace(files).apps.length > 0
}

/** The path from the folder `from` to the folder `to`, both relative to the project. */
function relativePath(from: string, to: string): string {
  const a = from ? from.split("/") : []
  const b = to ? to.split("/") : []
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  return [...Array<string>(a.length - same).fill(".."), ...b.slice(same)].join("/") || "."
}

/** Whether `target`, read from the folder `from`, stays inside the project. */
function staysInside(from: string, target: string): boolean {
  if (target.startsWith("/") || target.startsWith("~") || target.includes("\\") || /^[a-z]+:/i.test(target))
    return false
  const at = from ? from.split("/") : []
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment !== "..") at.push(segment)
    else if (at.pop() === undefined) return false
  }
  return true
}

/**
 * The local ranges of every `package.json`, in this order: `hamur` or `@hamur/*` becomes `version`; a `workspace:`
 * range of a member of the workspace becomes `file:<path to the member>`; a `link:` or `file:` range inside the project
 * stays; any other is removed.
 */
export function rewriteRanges(
  files: Record<string, string>,
  version: string,
): { files: Record<string, string>; changes: string[] } {
  const members = new Map<string, string>()
  for (const folder of workspaceMembers(files)?.members ?? []) {
    const name = packageOf(files, folder)?.name
    if (typeof name === "string") members.set(name, folder)
  }
  const out = { ...files }
  const changes: string[] = []
  for (const path of Object.keys(files).sort()) {
    if (path !== "package.json" && !path.endsWith("/package.json")) continue
    const folder = path.slice(0, -"package.json".length).replace(/\/$/, "")
    const pkg = packageOf(files, folder)
    if (!pkg) continue
    let changed = false
    for (const field of DEPENDENCY_FIELDS) {
      const deps = pkg[field]
      if (typeof deps !== "object" || deps === null || Array.isArray(deps)) continue
      const ranges = deps as Record<string, unknown>
      for (const [name, range] of Object.entries(ranges)) {
        if (typeof range !== "string" || !LOCAL_RANGE.test(range)) continue
        let next: string | undefined
        if (name === "hamur" || name.startsWith("@hamur/")) next = version
        else if (range.startsWith("workspace:") && members.has(name))
          next = `file:${relativePath(folder, members.get(name)!)}`
        else if (!range.startsWith("workspace:") && staysInside(folder, range.slice(range.indexOf(":") + 1))) continue
        if (next === undefined) delete ranges[name]
        else ranges[name] = next
        changes.push(`${path}: ${name} ${range} → ${next ?? "removed"}`)
        changed = true
      }
    }
    if (changed) out[path] = `${JSON.stringify(pkg, null, 2)}\n`
  }
  return { files: out, changes }
}

/** The notice of an import that changed or left out something: a title that counts, and a line for each. */
export function importNotice({
  changes,
  leftOut,
}: Pick<Import, "changes" | "leftOut">): { title: string; lines: string[] } | undefined {
  if (!changes.length && !leftOut.length) return undefined
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return {
    title: `The import changed ${count(changes.length, "range", "ranges")} and left out ${count(leftOut.length, "path", "paths")}.`,
    lines: [...changes, ...(leftOut.length ? [`Left out of the import: ${leftOut.join(", ")}`] : [])],
  }
}
