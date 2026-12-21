import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readExample, type ExampleList } from "../shared/examples.ts"
import { pinnedHamur } from "./base.ts"

const root = join(import.meta.dir, "..")
const LIST = join(root, "shared", "examples.json")
const REPOSITORY = "https://github.com/productdevbook/hamur"

export const pinned = async (): Promise<string> => pinnedHamur(await Bun.file(join(root, "package.json")).json())

async function git(args: string[]): Promise<{ code: number; stdout: string }> {
  const child = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "inherit" })
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { code, stdout }
}

/** Clones `examples/` of the release's tag into the empty folder `dir`; resolves the commit. */
export async function cloneExamples(version: string, dir: string): Promise<string> {
  const clone = ["clone", "--depth", "1", "--branch", `v${version}`, "--filter=blob:none", "--sparse", REPOSITORY, dir]
  if ((await git(clone)).code !== 0)
    throw new Error(
      `productdevbook/hamur has no tag v${version}; the example list is read at the tag of the release the playground runs`,
    )
  const checkout = await git(["-C", dir, "sparse-checkout", "set", "examples"])
  if (checkout.code !== 0) throw new Error(`git sparse-checkout of productdevbook/hamur exited with ${checkout.code}`)
  const head = await git(["-C", dir, "rev-parse", "HEAD"])
  if (head.code !== 0) throw new Error(`git rev-parse of productdevbook/hamur exited with ${head.code}`)
  return head.stdout.trim()
}

/** The folders of `examples/` in a clone, in name order. */
export async function exampleFolders(clone: string): Promise<string[]> {
  const entries = await readdir(join(clone, "examples"), { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

async function filesOf(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  // One scan each: Bun.Glob finds nothing for a brace whose alternatives hold `**/`.
  for (const pattern of ["README.md", "**/package.json", "**/hamur.config.{ts,mts,js,mjs}"])
    for await (const path of new Bun.Glob(pattern).scan({ cwd: dir, onlyFiles: true }))
      files[path] = await Bun.file(join(dir, path)).text()
  return files
}

async function writeList(list: ExampleList): Promise<void> {
  await Bun.write(LIST, `${JSON.stringify(list, null, 2)}\n`)
}

async function main(): Promise<void> {
  const version = await pinned()
  // An install has no network to count on: the empty list lets the app build and typecheck without the clone.
  if (process.argv.includes("--if-missing")) {
    if (!(await Bun.file(LIST).exists())) await writeList({ version, commit: "", examples: [] })
    return
  }
  const dir = await mkdtemp(join(tmpdir(), "play-examples-"))
  try {
    const commit = await cloneExamples(version, dir)
    const examples = []
    for (const name of await exampleFolders(dir))
      examples.push(readExample(name, await filesOf(join(dir, "examples", name)), version))
    await writeList({ version, commit, examples })
    console.log(`shared/examples.json: ${examples.length} examples of v${version}, ${commit}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (import.meta.main)
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
