import { describe, expect, test } from "bun:test"
import { applyLink, dependenciesChanged, isShown, leftOutLine, linkFiles, longLinkLine, tabsToOpen } from "./project.ts"

describe("a project and its base", () => {
  const base = { "app/pages/index.ts": "home", "server/hello.ts": "hello", "package.json": "{}" }

  test("a link's files apply on the base project, and a deletion it cannot apply is listed", () => {
    expect(applyLink(base, { "app/pages/index.ts": "edited", "server/hello.ts": null, "gone.ts": null })).toEqual({
      files: { "app/pages/index.ts": "edited", "package.json": "{}" },
      skipped: ["gone.ts"],
    })
  })

  test("Share carries what differs and leaves out lockfiles and binary files", () => {
    const project = new Map([
      ["app/pages/index.ts", "edited"],
      ["package.json", "{}"],
      ["app/pages/about.ts", "about"],
      ["bun.lock", "lock"],
    ])
    const { files, leftOut } = linkFiles(base, project, new Set(["public/logo.png"]))
    expect(files).toEqual({ "app/pages/index.ts": "edited", "app/pages/about.ts": "about", "server/hello.ts": null })
    expect(leftOutLine(leftOut)).toBe("Left out of the link: bun.lock (lockfile), public/logo.png (binary)")
  })

  test("a long link says where it gets cut", () => {
    expect(longLinkLine(12345)).toBe(
      "This link is 12,345 characters; GitHub and most chats cut links longer than 8,000.",
    )
  })

  test("the tabs a link opens", () => {
    const files = { ...base, "app/pages/about.ts": "about" }
    expect(tabsToOpen(["app/pages/about.ts", "missing.ts"], {}, files)).toEqual(["app/pages/about.ts"])
    expect(
      tabsToOpen(undefined, { "server/hello.ts": null, "app/pages/about.ts": "a", "app/a.ts": "b" }, files),
    ).toEqual(["app/a.ts", "app/pages/about.ts"])
    expect(tabsToOpen(undefined, {}, files)).toEqual(["app/pages/index.ts"])
  })

  test("generated directories are not shown", () => {
    expect(isShown("app/pages/index.ts")).toBe(true)
    expect(isShown(".gitignore")).toBe(true)
    expect(isShown("node_modules/hamur/package.json")).toBe(false)
    expect(isShown(".hamur/tsconfig.json")).toBe(false)
    expect(isShown(".output/server/index.mjs")).toBe(false)
    expect(isShown(".data/kv/counter")).toBe(false)
    expect(isShown(".data")).toBe(false)
  })

  test("generated directories and .git are not shown at any depth", () => {
    expect(isShown("apps/web/.hamur/types.d.ts")).toBe(false)
    expect(isShown("packages/base/node_modules/x/index.js")).toBe(false)
    expect(isShown("apps/admin/.output/server/index.mjs")).toBe(false)
    expect(isShown("apps/web/.data/kv/x")).toBe(false)
    expect(isShown("vendor/lib/.git/HEAD")).toBe(false)
    expect(isShown("apps/web/app/pages/index.ts")).toBe(true)
    expect(isShown("apps/web/hamur.config.ts")).toBe(true)
  })

  test("Share carries no file of a nested generated directory, from the project or the base", () => {
    const project = new Map([
      ["apps/web/app/pages/index.ts", "edited"],
      ["apps/web/.hamur/types.d.ts", "generated"],
      ["packages/base/node_modules/x/index.js", "installed"],
    ])
    const base = { "apps/web/app/pages/index.ts": "home", "apps/admin/.hamur/old.d.ts": "old" }
    expect(linkFiles(base, project)).toEqual({ files: { "apps/web/app/pages/index.ts": "edited" }, leftOut: [] })
  })

  test("only a change of dependencies needs a new install", () => {
    const pkg = (deps: Record<string, string>, extra = {}) =>
      JSON.stringify({ name: "a", dependencies: deps, ...extra })
    expect(dependenciesChanged(pkg({ hamur: "0.2.0" }), pkg({ hamur: "0.2.0" }, { scripts: { x: "y" } }))).toBe(false)
    expect(dependenciesChanged(pkg({ a: "1", b: "2" }), pkg({ b: "2", a: "1" }))).toBe(false)
    expect(dependenciesChanged(pkg({ hamur: "0.2.0" }), pkg({ hamur: "0.2.0", zod: "4.0.0" }))).toBe(true)
    expect(dependenciesChanged(pkg({}), JSON.stringify({ devDependencies: { typescript: "6.0.3" } }))).toBe(true)
  })
})
