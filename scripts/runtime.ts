import { cp, rm } from "node:fs/promises"
import { dirname, join } from "node:path"

// The runtime starts its workers from /assets/ of the page's origin and its service worker from /sw.js.
const assets = join(dirname(Bun.resolveSync("@vivari/core", import.meta.dir)), "assets")
const publicDir = join(import.meta.dir, "..", "public")

await rm(join(publicDir, "assets"), { recursive: true, force: true })
await cp(assets, join(publicDir, "assets"), { recursive: true })
await Bun.write(join(publicDir, "sw.js"), Bun.file(join(assets, "sw.js")))
