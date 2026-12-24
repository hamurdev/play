import { expect, test } from "bun:test"
import { Files } from "./files.ts"
import { LIB_DIR, Service } from "./service.ts"

const ROOT = "/home/user/app"
const LIB = `interface Array<T> { length: number; map(): T[] }
interface Boolean {} interface CallableFunction {} interface Function {} interface IArguments {}
interface NewableFunction {} interface Number {} interface Object {} interface RegExp {}
interface String { readonly length: number }`

const side = (include: string[]) =>
  JSON.stringify({ compilerOptions: { lib: ["es5"], types: [], strict: true, noEmit: true }, include })

const PROJECT = {
  "tsconfig.json": JSON.stringify({
    files: [],
    references: [{ path: "./.hamur/tsconfig.app.json" }, { path: "./.hamur/tsconfig.server.json" }],
  }),
  ".hamur/tsconfig.app.json": side(["../app", "../shared", "./types"]),
  ".hamur/tsconfig.server.json": side(["../server", "../shared"]),
  ".hamur/types/routes.d.ts": "interface Routes { about: { slug: string } }",
  "app/page.ts": 'import { post } from "../shared/post"\nexport const title = post.title\n',
  "app/plain.js": "export const list = [1]\nlist.\n",
  "server/index.ts": "export const routes: Routes = 1",
  "shared/post.ts": "/** The newest post. */\nexport const post = { title: 'a', likes: 1 }",
  "notes/draft.ts": "export {}",
}

function service() {
  const texts = new Map(Object.entries(PROJECT).map(([path, text]) => [`${ROOT}/${path}`, text]))
  const files = new Files(
    ROOT,
    {
      read: (path) => texts.get(path),
      list: (dir) => {
        const below = [...texts.keys()].filter((path) => path.startsWith(`${dir}/`))
        return [...new Set(below.map((path) => /^[^/]+\/?/.exec(path.slice(dir.length + 1))![0]))]
      },
    },
    new Map([[`${LIB_DIR}/lib.es5.d.ts`, LIB]]),
  )
  return { service: new Service(files), files, texts }
}

const at = (path: string) => `${ROOT}/${path}`

test("a file belongs to the first tsconfig of the project that includes it", () => {
  const { service: types } = service()
  expect(types.configOf(at("app/page.ts"))).toBe(at(".hamur/tsconfig.app.json"))
  expect(types.configOf(at("shared/post.ts"))).toBe(at(".hamur/tsconfig.app.json"))
  expect(types.configOf(at("server/index.ts"))).toBe(at(".hamur/tsconfig.server.json"))
  expect(types.configOf(at("app/plain.js"))).toBe(at(".hamur/tsconfig.app.json"))
  expect(types.configOf(at("notes/draft.ts"))).toBeUndefined()
  expect(types.problems(at("notes/draft.ts"))).toEqual([])
})

test("each side sees its own declarations", () => {
  const { service: types } = service()
  expect(types.problems(at("app/page.ts"))).toEqual([])
  expect(types.problems(at("server/index.ts")).map(({ message }) => message)).toEqual(["Cannot find name 'Routes'."])
})

test("the editor's text has problems, completions and a type on hover", () => {
  const { service: types, files } = service()
  const page = at("app/page.ts")
  const text = PROJECT["app/page.ts"].replace("post.title", "post.titel")
  files.open({ [page]: text })
  expect(types.problems(page)).toEqual([
    {
      from: text.indexOf("titel"),
      to: text.indexOf("titel") + 5,
      severity: "error",
      message: "Property 'titel' does not exist on type '{ title: string; likes: number; }'. Did you mean 'title'?",
    },
  ])
  const completions = types.completions(page, text.indexOf("titel") + 2)
  expect(completions?.from).toBe(text.indexOf("titel"))
  expect(completions?.items.map(({ label, type }) => [label, type])).toEqual([
    ["likes", "property"],
    ["title", "property"],
  ])
  expect(types.details(page, text.indexOf("titel"), "likes")?.code).toBe("(property) likes: number")
  expect(types.hover(page, text.indexOf("post.titel") + 1)).toMatchObject({
    from: text.indexOf("post.titel"),
    text: "The newest post.",
  })
  files.open({})
  expect(types.problems(page)).toEqual([])
})

test("an import of a Vue component is no problem, and one of a missing file is", () => {
  const { service: types, files } = service()
  const page = at("app/page.ts")
  files.open({ [page]: 'import Card from "./card.vue"\nimport { a } from "./a"\nexport const both = [Card, a]' })
  expect(types.problems(page).map(({ message }) => message)).toEqual([
    "Cannot find module './a' or its corresponding type declarations.",
  ])
})

test("an app hamur typegen has not run in has no types until it has", () => {
  const { service: types, texts } = service()
  texts.set(at("web/tsconfig.json"), JSON.stringify({ extends: "./.hamur/tsconfig.json", include: ["app"] }))
  texts.set(at("web/app/page.ts"), "export const x: number = 'a'")
  types.changed([at("web")])
  expect(types.configOf(at("web/app/page.ts"))).toBeUndefined()
  texts.set(at("web/.hamur/tsconfig.json"), side([]))
  types.changed([at("web/.hamur"), at("web/.hamur/tsconfig.json")])
  expect(types.problems(at("web/app/page.ts")).map(({ message }) => message)).toEqual([
    "Type 'string' is not assignable to type 'number'.",
  ])
})

test("an import finds a file that came, and loses one that went", () => {
  const { service: types, texts } = service()
  const page = at("app/page.ts")
  expect(types.problems(page)).toEqual([])
  const post = texts.get(at("shared/post.ts"))!
  texts.delete(at("shared/post.ts"))
  types.changed([at("shared/post.ts")])
  expect(types.problems(page).map(({ message }) => message)).toEqual([
    "Cannot find module '../shared/post' or its corresponding type declarations.",
  ])
  texts.set(at("shared/post.ts"), post)
  types.changed([at("shared/post.ts")])
  expect(types.problems(page)).toEqual([])
})
