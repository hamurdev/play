import type { FileSystemTree } from "@vivari/core"

/** The files as the runtime mounts them, nested by folder. */
export function toTree(files: Record<string, string>): FileSystemTree {
  const tree: FileSystemTree = {}
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/")
    let dir = tree
    for (const part of parts.slice(0, -1)) {
      const node = (dir[part] ??= { directory: {} })
      if (!("directory" in node)) throw new Error(`${path}: ${part} is a file`)
      dir = node.directory
    }
    dir[parts.at(-1)!] = { file: { contents: text } }
  }
  return tree
}

export type FileKind = "code" | "json" | "text" | "file"

export const FILE_KINDS: readonly FileKind[] = ["code", "json", "text", "file"]

/** Which icon the tree and the tabs show for a file. */
export function fileKind(path: string): FileKind {
  if (/\.(?:ts|tsx|js|jsx|vue|svelte)$/.test(path)) return "code"
  if (path.endsWith(".json")) return "json"
  if (path.endsWith(".md")) return "text"
  return "file"
}

/** One row of the tree view; `key` is the project's path of it, a folder's ending in `/`. */
export interface TreeEntry {
  key: string
  path: string
  name: string
  parent: string
  folder: boolean
}

export function treeEntry(key: string): TreeEntry {
  const folder = key.endsWith("/")
  const path = folder ? key.slice(0, -1) : key
  const slash = path.lastIndexOf("/")
  return { key, path, name: path.slice(slash + 1), parent: slash === -1 ? "" : path.slice(0, slash), folder }
}

const order = (a: TreeEntry, b: TreeEntry) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1)

/** The keys in each folder (`""` for the top) in the order the tree shows them: folders first, then by name. */
export function treeChildren(keys: readonly string[]): Map<string, string[]> {
  const byParent = new Map<string, TreeEntry[]>()
  for (const key of keys) {
    const entry = treeEntry(key)
    const siblings = byParent.get(entry.parent)
    if (siblings) siblings.push(entry)
    else byParent.set(entry.parent, [entry])
  }
  return new Map([...byParent].map(([parent, entries]) => [parent, entries.sort(order).map((entry) => entry.key)]))
}

/** The rows a tree showing `before` gains and loses to show `after`; the gained ones come parents first. */
export function treeChanges(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const had = new Set(before)
  const has = new Set(after)
  return {
    added: after.filter((key) => !had.has(key)).sort(),
    removed: before.filter((key) => !has.has(key)),
  }
}
