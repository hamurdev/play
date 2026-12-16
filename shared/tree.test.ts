import { describe, expect, test } from "bun:test"
import { fileKind, toTree, treeChanges, treeChildren, treeEntry } from "./tree.ts"

describe("toTree", () => {
  test("nests the files by folder, as the runtime mounts them", () => {
    expect(toTree({ "package.json": "{}", "app/pages/index.ts": "export {}", "app/app.ts": "" })).toEqual({
      "package.json": { file: { contents: "{}" } },
      app: {
        directory: {
          pages: { directory: { "index.ts": { file: { contents: "export {}" } } } },
          "app.ts": { file: { contents: "" } },
        },
      },
    })
  })

  test("refuses a file that is also a folder", () => {
    expect(() => toTree({ app: "", "app/app.ts": "" })).toThrow("app/app.ts: app is a file")
  })
})

test("fileKind gives the icon of a file by its extension", () => {
  expect(["a.ts", "a.tsx", "a.js", "a.jsx", "a.vue", "a.svelte"].map(fileKind)).toEqual(Array(6).fill("code"))
  expect(fileKind("package.json")).toBe("json")
  expect(fileKind("README.md")).toBe("text")
  expect(["bun.lock", ".gitignore", "public/logo.svg", "a.json5"].map(fileKind)).toEqual(Array(4).fill("file"))
})

test("treeEntry reads a key, a folder's ending in a slash", () => {
  expect(treeEntry("app/pages/")).toEqual({
    key: "app/pages/",
    path: "app/pages",
    name: "pages",
    parent: "app",
    folder: true,
  })
  expect(treeEntry("package.json")).toEqual({
    key: "package.json",
    path: "package.json",
    name: "package.json",
    parent: "",
    folder: false,
  })
})

test("treeChildren lists each folder's rows, folders first and then by name", () => {
  const children = treeChildren([
    "app/",
    "app/pages/",
    "app/pages/index.ts",
    "app/app.ts",
    "README.md",
    "bun.lock",
    "public/",
  ])
  expect(children.get("")).toEqual(["app/", "public/", "bun.lock", "README.md"])
  expect(children.get("app")).toEqual(["app/pages/", "app/app.ts"])
  expect(children.get("app/pages")).toEqual(["app/pages/index.ts"])
  expect(children.has("public")).toBe(false)
})

test("treeChanges gives the rows to insert, parents first, and the rows to remove; the others stay", () => {
  const before = ["app/", "app/a.ts", "app/b.ts", "package.json"]
  const after = ["app/", "app/b.ts", "lib/", "lib/util/", "lib/util/x.ts", "package.json"]
  expect(treeChanges(before, after)).toEqual({ added: ["lib/", "lib/util/", "lib/util/x.ts"], removed: ["app/a.ts"] })
  expect(treeChanges(after, after)).toEqual({ added: [], removed: [] })
})
