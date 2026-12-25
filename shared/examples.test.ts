import { afterEach, describe, expect, test } from "bun:test"
import { FAILS, readExample } from "./examples.ts"

const pkg = (fields: object = {}) => JSON.stringify({ dependencies: { "@hamur/adapter-html": "1.2.3" }, ...fields })

const read = (files: Record<string, string>) => readExample("demo", files, "1.2.3")

test("an entry names the folder at the release's tag", () => {
  expect(read({ "package.json": pkg() })).toEqual({
    name: "demo",
    framework: "html",
    description: "",
    url: "/github/productdevbook/hamur/tree/v1.2.3/examples/demo",
    source: "https://github.com/productdevbook/hamur/tree/v1.2.3/examples/demo",
  })
})

describe("the description", () => {
  const readme = [
    "# demo",
    "",
    "A [small](https://hamur.dev) **app** on `@hamur/adapter-html` with `__dirname`,",
    "in *two* lines. A second sentence.",
  ].join("\n")

  test("is the README's first sentence as plain text", () => {
    expect(read({ "package.json": pkg(), "README.md": readme }).description).toBe(
      "A small app on @hamur/adapter-html with __dirname, in two lines.",
    )
  })

  test("is the package.json's description when it has one", () => {
    expect(read({ "package.json": pkg({ description: "Its own." }), "README.md": readme }).description).toBe("Its own.")
  })

  test("passes over a code block before the first paragraph", () => {
    const fenced = "# demo\n\n```sh\nbun install\n\nbun dev\n```\n\nThe text. More."
    expect(read({ "package.json": pkg(), "README.md": fenced }).description).toBe("The text.")
  })
})

test("an example using the Qwik adapter is playable", () => {
  const example = read({ "package.json": pkg({ dependencies: { "@hamur/adapter-qwik": "1.2.3" } }) })
  expect(example.framework).toBe("qwik")
  expect(example.why).toBeUndefined()
})

describe("why it does not run", () => {
  afterEach(() => {
    delete FAILS.demo
  })

  test("a folder with no package.json", () => {
    expect(read({ "react/package.json": pkg() }).why).toBe(
      "Its apps have no package.json of their own; they run inside the hamur repository's workspace.",
    )
  })

  test("a framework the playground does not offer", () => {
    const files = { "package.json": pkg({ dependencies: { "@hamur/adapter-other": "1.2.3" } }) }
    expect(read(files).why).toBe("The playground does not run other yet.")
  })

  test("a package of any package.json that needs more than the in-browser Bun has", () => {
    const files = {
      "package.json": pkg(),
      "packages/a/package.json": pkg({ devDependencies: { "@hamur/content": "1" } }),
    }
    expect(read(files).why).toBe("Needs Bun.markdown, which the in-browser Bun does not have.")
  })

  test("a failure a CI run saw", () => {
    FAILS.demo = { step: "dev", line: "Error: no" }
    expect(read({ "package.json": pkg() }).why).toBe("Stops at the dev step in the playground: Error: no")
  })
})

test("a workspace lists its apps and takes its framework from the first", () => {
  const files = {
    "package.json": JSON.stringify({ workspaces: ["apps/*"] }),
    "apps/web/package.json": pkg({
      dependencies: { "@hamur/adapter-vue": "1.2.3" },
      scripts: { dev: "hamur dev" },
    }),
    "apps/web/hamur.config.ts": "",
  }
  expect(read(files)).toMatchObject({ framework: "vue", apps: ["apps/web"] })
})
