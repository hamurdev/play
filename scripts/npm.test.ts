import { describe, expect, test } from "bun:test"
import { dirname, join } from "node:path"
import { NPM, pack, packVersion } from "./npm.ts"

const assets = join(dirname(Bun.resolveSync("@vivari/core", import.meta.dir)), "assets")
const [kernel] = await Array.fromAsync(new Bun.Glob("kernel-worker-*.js").scan({ cwd: assets }))
const source = await Bun.file(join(assets, kernel!)).text()
const decode = /async function decodeNpmPack\(packBytes\) \{[\s\S]*?\n\}/.exec(source)![0]
const gunzipName = /await ([\w$]+)\(packBytes\)/.exec(decode)![1]!
const gunzipStart = source.indexOf(`async function ${gunzipName}(bytes) {`)
const gunzip = source.slice(gunzipStart, source.indexOf("\n}", gunzipStart) + 2)
const decodeNpmPack = new Function(`${gunzip}\n${decode}\nreturn decodeNpmPack`)() as (
  bytes: Uint8Array,
) => Promise<{ version: string; files: { path: string; bytes: Uint8Array }[] }>

describe("the npm pack", () => {
  test("the runtime reads back the version and every file", async () => {
    const files: [string, Uint8Array][] = [
      ["package.json", new TextEncoder().encode('{"name":"npm"}')],
      ["bin/npm-cli.js", new TextEncoder().encode("require('../lib/cli.js')\n")],
      ["empty", new Uint8Array()],
      ["node_modules/@npmcli/x/blob", new Uint8Array([0, 1, 254, 255])],
    ]
    const decoded = await decodeNpmPack(pack(NPM.version, files))
    expect(decoded.version).toBe(NPM.version)
    expect(decoded.files.map((file) => [file.path, [...file.bytes]])).toEqual(
      files.map(([path, bytes]) => [path, [...bytes]]),
    )
  })

  test("its version is read from the header", () => {
    expect(packVersion(pack("10.9.2", [["a", new Uint8Array([1])]]))).toBe("10.9.2")
  })

  test("bytes that are not a pack have no version", () => {
    expect(packVersion(new Uint8Array([1, 2, 3]))).toBeUndefined()
    expect(packVersion(Bun.gzipSync(new Uint8Array(8)))).toBeUndefined()
  })
})
