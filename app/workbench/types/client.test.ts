import { expect, test } from "bun:test"
import { isTyped } from "./client.ts"

test("the types hamur typegen writes and the packages count, and what tools keep for themselves does not", () => {
  const paths = [
    "app/pages/index.ts",
    ".hamur/types/routes.d.ts",
    "apps/web/.hamur/types-server/hamur.d.ts",
    ".hamur/tsconfig.app.json",
    "node_modules/zod/index.d.ts",
    ".hamur",
  ]
  expect(paths.filter(isTyped)).toEqual(paths)
  const kept = [".hamur/dev/client.js", "node_modules/.cache/vivari/a.js", ".git/HEAD", ".output/server.js", ".data/kv"]
  expect(kept.filter(isTyped)).toEqual([])
})
