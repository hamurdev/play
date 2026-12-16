import { describe, expect, test } from "bun:test"
import { MONOREPO } from "./fixtures/monorepo.ts"
import { projectFramework, readWorkspace, workspaceMembers } from "./workspace.ts"

const pkg = (value: unknown) => JSON.stringify(value)
const app = (name: string) => ({
  [`${name}/package.json`]: pkg({ name, scripts: { dev: "hamur dev" } }),
  [`${name}/hamur.config.ts`]: "export default {}",
})

describe("a workspace", () => {
  test("examples/monorepo has two apps and one layer package", () => {
    expect(readWorkspace(MONOREPO)).toEqual({ apps: ["apps/admin", "apps/web"], layers: ["packages/base"], notes: [] })
  })

  test("a script that runs hamur dev with flags is an app's; one that runs something else is not", () => {
    const files = {
      "package.json": pkg({ workspaces: ["apps/*"] }),
      ...app("apps/a"),
      "apps/b/package.json": pkg({ scripts: { dev: "hamur dev --port 3001" } }),
      "apps/b/hamur.config.mjs": "",
      "apps/c/package.json": pkg({ scripts: { dev: "hamur devtools" } }),
      "apps/c/hamur.config.ts": "",
    }
    expect(readWorkspace(files)).toEqual({ apps: ["apps/a", "apps/b"], layers: ["apps/c"], notes: [] })
  })

  test("the { packages } form", () => {
    const files = { "package.json": pkg({ workspaces: { packages: ["apps/*"] } }), ...app("apps/a") }
    expect(readWorkspace(files).apps).toEqual(["apps/a"])
  })

  test("a ! pattern removes what it matches", () => {
    const files = { "package.json": pkg({ workspaces: ["apps/*", "!apps/old"] }), ...app("apps/a"), ...app("apps/old") }
    expect(readWorkspace(files).apps).toEqual(["apps/a"])
  })

  test("a folder with no package.json is not a member", () => {
    const files = { "package.json": pkg({ workspaces: ["apps/*"] }), ...app("apps/a"), "apps/notes/readme.md": "" }
    expect(workspaceMembers(files)?.members).toEqual(["apps/a"])
  })

  test("a ** pattern is skipped with a note", () => {
    const files = { "package.json": pkg({ workspaces: ["apps/**", "apps/*"] }), ...app("apps/a") }
    expect(readWorkspace(files)).toEqual({
      apps: ["apps/a"],
      layers: [],
      notes: ['workspaces: "apps/**" is not read by the playground; list folders or "<dir>/*".'],
    })
  })

  test("a workspace with no app", () => {
    const files = { "package.json": pkg({ workspaces: ["packages/*"] }), "packages/a/package.json": pkg({ name: "a" }) }
    expect(readWorkspace(files)).toEqual({ apps: [], layers: [], notes: [] })
  })

  test("a project with no workspaces is one app at its root", () => {
    expect(readWorkspace({ "package.json": pkg({ name: "a" }) })).toEqual({ apps: [""], layers: [], notes: [] })
    expect(readWorkspace({})).toEqual({ apps: [""], layers: [], notes: [] })
  })
})

describe("the framework of a project", () => {
  test("the adapter of the root package.json", () => {
    expect(projectFramework(MONOREPO)).toBe("html")
    expect(projectFramework({ "package.json": pkg({ devDependencies: { "@hamur/adapter-vue": "0.2.0" } }) })).toBe(
      "vue",
    )
  })

  test("else the first workspace app's", () => {
    const files = {
      "package.json": pkg({ workspaces: ["apps/*"] }),
      "apps/a/package.json": pkg({ scripts: { dev: "hamur dev" }, dependencies: { "@hamur/adapter-react": "0.2.0" } }),
      "apps/a/hamur.config.ts": "",
      "apps/b/package.json": pkg({ scripts: { dev: "hamur dev" }, dependencies: { "@hamur/adapter-vue": "0.2.0" } }),
      "apps/b/hamur.config.ts": "",
    }
    expect(projectFramework(files)).toBe("react")
  })

  test("else html", () => {
    expect(projectFramework({ "package.json": pkg({ dependencies: { hamur: "0.2.0" } }) })).toBe("html")
  })
})
