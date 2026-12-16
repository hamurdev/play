import { afterAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readBase } from "./base.ts"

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
