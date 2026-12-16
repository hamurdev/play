import { afterAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pinHamur, readBase } from "./base.ts"

const dir = await mkdtemp(join(tmpdir(), "play-base-"))
afterAll(() => rm(dir, { recursive: true, force: true }))

test("a base project is what init wrote, less what a browser has no use for", async () => {
  const write = (path: string, text: string) => Bun.write(join(dir, path), text)
  await Promise.all([
    write("package.json", "{}"),
    write(".gitignore", "node_modules"),
    write("app/pages/index.ts", "home"),
    write("test/app.test.ts", "test"),
    write("AGENTS.md", "rules"),
    write("CLAUDE.md", "rules"),
    write(".vscode/settings.json", "{}"),
    write("docs/AGENTS.md", "kept"),
  ])
  expect(await readBase(dir)).toEqual({
    ".gitignore": "node_modules",
    "app/pages/index.ts": "home",
    "docs/AGENTS.md": "kept",
    "package.json": "{}",
  })
})

test("the base project's hamur packages are the playground's exact pin, whatever range init wrote", () => {
  const written = JSON.stringify(
    {
      name: "app",
      dependencies: { "@hamur/adapter-html": "^0.2.0", hamur: "^0.2.0", zod: "^4.0.0" },
      devDependencies: { "@hamur/devtools": "~0.2.0", "@types/bun": "latest", typescript: "^6.0.0" },
    },
    null,
    2,
  )
  expect(JSON.parse(pinHamur(written, "0.2.1"))).toEqual({
    name: "app",
    dependencies: { "@hamur/adapter-html": "0.2.1", hamur: "0.2.1", zod: "^4.0.0" },
    devDependencies: { "@hamur/devtools": "0.2.1", "@types/bun": "latest", typescript: "^6.0.0" },
  })
})

test("a package.json with no hamur package keeps its dependencies", () => {
  const text = pinHamur(JSON.stringify({ name: "app", dependencies: { zod: "^4.0.0" } }), "0.2.1")
  expect(text).toBe(`${JSON.stringify({ name: "app", dependencies: { zod: "^4.0.0" } }, null, 2)}\n`)
})
