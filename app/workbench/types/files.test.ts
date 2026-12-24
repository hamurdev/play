import { describe, expect, test } from "bun:test"
import { Files } from "./files.ts"

const ROOT = "/home/user/app"

/** `paths` are relative to the project; a folder is there for every file under it. */
function project(paths: Record<string, string>) {
  const texts = new Map(Object.entries(paths).map(([path, text]) => [`${ROOT}/${path}`, text]))
  const calls: string[] = []
  const files = new Files(
    ROOT,
    {
      read(path) {
        calls.push(`read ${path.slice(ROOT.length + 1)}`)
        return texts.get(path)
      },
      list(dir) {
        calls.push(`list ${dir.slice(ROOT.length + 1)}`)
        const below = [...texts.keys()].filter((path) => path.startsWith(`${dir}/`))
        return [...new Set(below.map((path) => /^[^/]+\/?/.exec(path.slice(dir.length + 1))![0]))]
      },
    },
    new Map([["/typescript/lib/lib.d.ts", "declare const lib: 1"]]),
  )
  return { files, texts, calls }
}

describe("the files TypeScript reads", () => {
  test("whether a path exists comes from one listing of each folder", () => {
    const { files, calls } = project({ "app/a.ts": "a", "app/b/c.ts": "c" })
    expect(files.fileExists(`${ROOT}/app/a.ts`)).toBe(true)
    expect(files.fileExists(`${ROOT}/app/a.tsx`)).toBe(false)
    expect(files.fileExists(`${ROOT}/app/b`)).toBe(false)
    expect(files.directoryExists(`${ROOT}/app/b`)).toBe(true)
    expect(files.directoryExists(`${ROOT}/app/b/`)).toBe(true)
    expect(calls).toEqual(["list ", "list app"])
  })

  test("a path in a missing folder or outside the project asks for nothing more", () => {
    const { files, calls } = project({ "app/a.ts": "a" })
    expect(files.fileExists(`${ROOT}/node_modules/x/y/index.d.ts`)).toBe(false)
    expect(files.directoryExists("/home/user/node_modules")).toBe(false)
    expect(files.read("/etc/passwd")).toBeUndefined()
    expect(calls).toEqual(["list "])
  })

  test("TypeScript's own declarations are read without the disk", () => {
    const { files, calls } = project({})
    expect(files.fileExists("/typescript/lib/lib.d.ts")).toBe(true)
    expect(files.read("/typescript/lib/lib.d.ts")).toBe("declare const lib: 1")
    expect(calls).toEqual([])
  })

  test("the editor's text stands in for the file's, and the version follows the text", () => {
    const path = `${ROOT}/app/a.ts`
    const { files } = project({ "app/a.ts": "a" })
    const saved = files.version(path)
    files.open({ [path]: "a" })
    expect(files.version(path)).toBe(saved)
    files.open({ [path]: "edited" })
    expect(files.read(path)).toBe("edited")
    expect(files.version(path)).not.toBe(saved)
    const { generation } = files
    files.open({ [path]: "edited" })
    expect(files.generation).toBe(generation)
    files.open({})
    expect(files.read(path)).toBe("a")
  })

  test("a changed file is read again, and only an entry that came or went is a move", () => {
    const { files, texts, calls } = project({ "app/a.ts": "a", "app/b.ts": "b" })
    const path = `${ROOT}/app/a.ts`
    files.read(path)
    files.read(`${ROOT}/app/b.ts`)
    calls.length = 0
    texts.set(path, "a2")
    expect(files.changed([path])).toBe(false)
    expect(files.read(path)).toBe("a2")
    expect(files.read(`${ROOT}/app/b.ts`)).toBe("b")
    expect(calls).toEqual(["list app", "read app/a.ts"])

    texts.set(`${ROOT}/app/c.ts`, "c")
    expect(files.changed([`${ROOT}/app/c.ts`])).toBe(true)
    expect(files.read(`${ROOT}/app/c.ts`)).toBe("c")
  })

  test("a removed folder takes what was held under it along", () => {
    const { files, texts } = project({ "app/a.ts": "a", "app/b/c.ts": "c" })
    const path = `${ROOT}/app/b/c.ts`
    expect(files.read(path)).toBe("c")
    texts.delete(path)
    expect(files.changed([`${ROOT}/app/b`])).toBe(true)
    expect(files.directoryExists(`${ROOT}/app/b`)).toBe(false)
    expect(files.read(path)).toBeUndefined()
  })
})
