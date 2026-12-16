import { cp, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { NPM, npmPack, packVersion } from "./npm.ts"

// The runtime starts its workers from /assets/ of the page's origin, its service worker from /sw.js, and the npm
// that runs `bun install` from /vendor/npm-pack.bin.
const assets = join(dirname(Bun.resolveSync("@vivari/core", import.meta.dir)), "assets")
const publicDir = join(import.meta.dir, "..", "public")

await rm(join(publicDir, "assets"), { recursive: true, force: true })
await cp(assets, join(publicDir, "assets"), { recursive: true })
await Bun.write(join(publicDir, "sw.js"), Bun.file(join(assets, "sw.js")))

const npm = Bun.file(join(publicDir, "vendor", "npm-pack.bin"))
if (!(await npm.exists()) || packVersion(await npm.arrayBuffer()) !== NPM.version) await Bun.write(npm, await npmPack())
