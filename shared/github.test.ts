import { describe, expect, test } from "bun:test"
import { gitHubStandIn, rateLimited, type Repository, type StandIn } from "../tests/github.ts"
import { MONOREPO } from "./fixtures/monorepo.ts"
import {
  GITHUB_API,
  GITHUB_RAW,
  importError,
  importKey,
  importNotice,
  importPathOf,
  importRepository,
  isHamurApp,
  parseGitHubPath,
  rewriteRanges,
  type GitHubSource,
} from "./github.ts"

const SHA = "a".repeat(40)
const VERSION = "0.2.0"

describe("an import's path", () => {
  test("a folder at the default branch, and at a ref in GitHub's own form", () => {
    expect(parseGitHubPath("/github/productdevbook/hamur/examples/html-basic")).toEqual({
      owner: "productdevbook",
      repo: "hamur",
      dir: "examples/html-basic",
    })
    expect(parseGitHubPath("/github/productdevbook/hamur/tree/v0.2.0/examples/html-basic")).toEqual({
      owner: "productdevbook",
      repo: "hamur",
      ref: "v0.2.0",
      dir: "examples/html-basic",
    })
    expect(parseGitHubPath("/github/a/b")).toEqual({ owner: "a", repo: "b", dir: "" })
    expect(parseGitHubPath("/github/a/b/tree/main/")).toEqual({ owner: "a", repo: "b", ref: "main", dir: "" })
  })

  test("anything else is not an import", () => {
    expect(parseGitHubPath("/github/a")).toBeUndefined()
    expect(parseGitHubPath("/github/a b/c")).toBeUndefined()
    expect(parseGitHubPath("/github/a/b/x/%2E%2E/y")).toBeUndefined()
    expect(parseGitHubPath("/")).toBeUndefined()
  })

  test("the commit's path and the draft key's part", () => {
    const source = { owner: "o", repo: "r", ref: "main", dir: "examples/a b" }
    expect(importPathOf(source, SHA)).toBe(`/github/o/r/tree/${SHA}/examples/a%20b`)
    expect(importPathOf({ owner: "o", repo: "r", dir: "" }, SHA)).toBe(`/github/o/r/tree/${SHA}`)
    expect(importKey(source, SHA)).toBe(`o/r/${SHA}/examples/a b`)
  })
})

describe("the ranges of an imported package.json", () => {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

  test("a member's workspace: range becomes file: of its path from the depending folder", () => {
    const { files, changes } = rewriteRanges(MONOREPO, VERSION)
    expect(JSON.parse(files["apps/web/package.json"]!).dependencies).toEqual({
      "@acme/base": "file:../../packages/base",
    })
    expect(JSON.parse(files["apps/admin/package.json"]!).dependencies).toEqual({
      "@acme/base": "file:../../packages/base",
    })
    expect(files["package.json"]).toBe(MONOREPO["package.json"]!)
    expect(changes).toEqual([
      "apps/admin/package.json: @acme/base workspace:* → file:../../packages/base",
      "apps/web/package.json: @acme/base workspace:* → file:../../packages/base",
    ])
  })

  test("hamur and @hamur/* with a local range become the release's version first, members or not", () => {
    const files = {
      "package.json": json({
        workspaces: ["packages/*"],
        dependencies: {
          hamur: "workspace:*",
          "@hamur/seo": "link:../seo",
          "@hamur/adapter-html": "file:packages/adapter",
        },
      }),
      "packages/adapter/package.json": json({ name: "@hamur/adapter-html" }),
    }
    const { files: out, changes } = rewriteRanges(files, VERSION)
    expect(JSON.parse(out["package.json"]!).dependencies).toEqual({
      hamur: VERSION,
      "@hamur/seo": VERSION,
      "@hamur/adapter-html": VERSION,
    })
    expect(changes).toEqual([
      `package.json: hamur workspace:* → ${VERSION}`,
      `package.json: @hamur/seo link:../seo → ${VERSION}`,
      `package.json: @hamur/adapter-html file:packages/adapter → ${VERSION}`,
    ])
  })

  test("a link: or file: range inside the imported folder stays", () => {
    const files = {
      ...MONOREPO,
      "apps/web/package.json": json({ dependencies: { "@acme/base": "link:../../packages/base", ui: "file:./ui" } }),
    }
    const { files: out, changes } = rewriteRanges(files, VERSION)
    expect(out["apps/web/package.json"]).toBe(files["apps/web/package.json"])
    expect(changes.filter((line) => line.startsWith("apps/web/"))).toEqual([])
  })

  test("any other local range is removed", () => {
    const files = {
      ...MONOREPO,
      "apps/web/package.json": json({
        dependencies: {
          "@acme/base": "workspace:*",
          "@acme/gone": "workspace:^",
          outside: "file:../../../x",
          abs: "link:/x",
        },
      }),
    }
    const { files: out, changes } = rewriteRanges(files, VERSION)
    expect(JSON.parse(out["apps/web/package.json"]!).dependencies).toEqual({ "@acme/base": "file:../../packages/base" })
    expect(changes.filter((line) => line.startsWith("apps/web/"))).toEqual([
      "apps/web/package.json: @acme/base workspace:* → file:../../packages/base",
      "apps/web/package.json: @acme/gone workspace:^ → removed",
      "apps/web/package.json: outside file:../../../x → removed",
      "apps/web/package.json: abs link:/x → removed",
    ])
  })

  test("the notice counts and lists", () => {
    expect(importNotice({ changes: [], leftOut: [] })).toBeUndefined()
    expect(
      importNotice({
        changes: ["package.json: a workspace:* → removed"],
        leftOut: ["bun.lock (lockfile)", "x.png (binary)"],
      }),
    ).toEqual({
      title: "The import changed 1 range and left out 2 paths.",
      lines: ["package.json: a workspace:* → removed", "Left out of the import: bun.lock (lockfile), x.png (binary)"],
    })
  })
})

const source = (dir: string, ref?: string, repo = "r"): GitHubSource => ({
  owner: "o",
  repo,
  dir,
  ...(ref ? { ref } : {}),
})

describe("an import", () => {
  const files = {
    "x/README.md": "# root",
    "x/app/package.json": JSON.stringify({
      dependencies: { "@hamur/adapter-preact": "workspace:*", hamur: "workspace:*" },
    }),
    "x/app/hamur.config.ts": "export default {}",
    "x/app/app/pages/index.tsx": "export default () => <h1>Hi</h1>",
    "x/app/bun.lock": "lock",
    "x/app/node_modules/a/index.js": "a",
    "x/app/node_modules/b/index.js": "b",
    "x/app/public/logo.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]),
  }
  const repository = (more: Partial<Repository> = {}): Repository => ({
    owner: "o",
    repo: "r",
    commit: SHA,
    files,
    ...more,
  })
  const fetchOf = (github: StandIn) => (url: string) => github.answer(url)

  test("two API requests, then the folder's files from raw.githubusercontent.com", async () => {
    const github = gitHubStandIn(
      repository({
        extra: [
          { path: "x/app/vendor", type: "commit", mode: "160000" },
          { path: "x/app/link.ts", type: "blob", mode: "120000", size: 5 },
        ],
      }),
    )
    const imported = await importRepository(source("x/app"), { version: VERSION, fetch: fetchOf(github) })
    expect(imported.sha).toBe(SHA)
    expect(imported.framework).toBe("preact")
    expect(Object.keys(imported.files)).toEqual(["app/pages/index.tsx", "hamur.config.ts", "package.json"])
    expect(JSON.parse(imported.files["package.json"]!).dependencies).toEqual({
      "@hamur/adapter-preact": VERSION,
      hamur: VERSION,
    })
    expect(imported.changes).toEqual([
      `package.json: @hamur/adapter-preact workspace:* → ${VERSION}`,
      `package.json: hamur workspace:* → ${VERSION}`,
    ])
    expect(imported.leftOut).toEqual([
      "bun.lock (lockfile)",
      "link.ts (symlink)",
      "node_modules/ (generated)",
      "public/logo.png (binary)",
      "vendor (submodule)",
    ])
    expect(github.asked.filter((url) => url.startsWith(GITHUB_API))).toEqual([
      `${GITHUB_API}/repos/o/r/commits/HEAD`,
      `${GITHUB_API}/repos/o/r/git/trees/tree-of-${SHA}?recursive=1`,
    ])
    expect(github.asked.filter((url) => url.startsWith(GITHUB_RAW)).sort()).toEqual([
      `${GITHUB_RAW}/o/r/${SHA}/x/app/app/pages/index.tsx`,
      `${GITHUB_RAW}/o/r/${SHA}/x/app/hamur.config.ts`,
      `${GITHUB_RAW}/o/r/${SHA}/x/app/package.json`,
      `${GITHUB_RAW}/o/r/${SHA}/x/app/public/logo.png`,
    ])
  })

  test("the ref is asked as given", async () => {
    const github = gitHubStandIn(repository())
    await importRepository(source("x/app", "main"), { version: VERSION, fetch: fetchOf(github) })
    expect(github.asked[0]).toBe(`${GITHUB_API}/repos/o/r/commits/main`)
  })

  test("a workspace keeps its members, and its framework is read as a project's", async () => {
    const github = gitHubStandIn(
      repository({
        files: Object.fromEntries(Object.entries(MONOREPO).map(([path, text]) => [`examples/monorepo/${path}`, text])),
      }),
    )
    const imported = await importRepository(source("examples/monorepo"), { version: VERSION, fetch: fetchOf(github) })
    expect(imported.framework).toBe("html")
    expect(JSON.parse(imported.files["apps/web/package.json"]!).dependencies).toEqual({
      "@acme/base": "file:../../packages/base",
    })
  })

  test("a workspace is a Hamur app when it has an app", () => {
    const root = JSON.stringify({ workspaces: ["apps/*"] })
    const member = JSON.stringify({ scripts: { dev: "hamur dev" } })
    expect(isHamurApp({ "package.json": root, "apps/a/package.json": member, "apps/a/hamur.config.ts": "" })).toBe(true)
    expect(isHamurApp({ "package.json": root, "apps/a/package.json": member })).toBe(false)
  })

  const refused = (
    asked: GitHubSource,
    more: Partial<Repository> = {},
    before?: (url: string) => Response | undefined,
  ) =>
    importRepository(asked, { version: VERSION, fetch: fetchOf(gitHubStandIn(repository(more), before)) }).then(
      () => "imported",
      (error: Error) => error.message,
    )

  test("each refusal says why", async () => {
    expect(await refused(source("x/app", undefined, "missing"))).toBe("github.com/o/missing is not a public repository")
    expect(await refused(source("x/app", "nope"))).toBe('github.com/o/r has no branch, tag or commit "nope"')
    expect(
      await refused(source("x/app", "gone"), {}, (url) =>
        url.endsWith("/commits/gone") ? new Response("{}", { status: 404 }) : undefined,
      ),
    ).toBe('github.com/o/r has no branch, tag or commit "gone"')
    expect(await refused(source("y"))).toBe(`y is not a directory of github.com/o/r at ${SHA.slice(0, 7)}`)
    expect(await refused(source("y", "main"))).toBe("y is not a directory of github.com/o/r at main")
    expect(await refused(source("x"))).toBe(
      'x is not a Hamur app: it has no hamur.config.ts and no "hamur" in package.json',
    )
    expect(await refused(source("x"), { files: { ...files, "x/package.json": JSON.stringify({ name: "x" }) } })).toBe(
      'x is not a Hamur app: it has no hamur.config.ts and no "hamur" in package.json',
    )
    expect(importError.notApp(source(""))).toBe(
      'github.com/o/r is not a Hamur app: it has no hamur.config.ts and no "hamur" in package.json',
    )
  })

  test("past the limits of a link, before a file is read", async () => {
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, at) => [`big/f${at}.ts`, "x"]))
    const github = gitHubStandIn(
      repository({ files: { ...many, "big/package.json": JSON.stringify({ dependencies: { hamur: "0.2.0" } }) } }),
    )
    const message = await importRepository(source("big"), { version: VERSION, fetch: fetchOf(github) }).catch(
      (error: Error) => error.message,
    )
    expect(message).toBe("files: 502 paths, at most 500")
    expect(github.asked.some((url) => url.startsWith(GITHUB_RAW))).toBe(false)
  })

  test("GitHub's rate limit says when this browser can import again", async () => {
    const reset = new Date(2026, 11, 16, 9, 5)
    const line = "GitHub allows 60 requests an hour without a sign-in; this browser can import again at 09:05."
    expect(await refused(source("x/app"), {}, () => rateLimited(reset))).toBe(line)
    expect(
      await refused(source("x/app"), {}, (url) => (url.includes("/git/trees/") ? rateLimited(reset) : undefined)),
    ).toBe(line)
  })
})
