import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { LOCKFILES } from "../shared/project.ts"
import { pinHamur, pinnedHamur, readBase } from "./base.ts"

const root = join(import.meta.dir, "..")
const baseDir = join(root, "public", "base")
const depsDir = join(root, "public", "deps")
const runtimeDir = dirname(Bun.resolveSync("@vivari/core", root))
const treeModule = new Bun.Transpiler({ loader: "ts" }).transformSync(
  await Bun.file(join(root, "shared", "tree.ts")).text(),
)

const MAX_ASSET = 25 * 1024 * 1024

const ISOLATION = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin",
}

const PAGE = `<!doctype html>
<meta charset="utf-8">
<script type="module">
import { Vivari } from "/vivari.js"
import { toTree } from "/tree.js"
const APP = "/home/user/app"
const CACHES = APP + "/node_modules/.cache"
const CACHE = CACHES + "/vivari"
const CLIENT = CACHE + "/client"
const ANSWER = 'const response = await fetch("http://localhost:3000/"); await response.arrayBuffer(); console.log("GET / " + response.status); process.exit(response.ok ? 0 : 1)'
const PRUNE_DEPS = 'import { readdirSync, rmSync } from "node:fs"; const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = dir + "/" + entry.name; if (entry.isDirectory()) walk(path); else if (entry.name.endsWith(".node") || /\\\\.(?:[cm]?js|ts|css)\\\\.map$/.test(entry.name)) rmSync(path) } }; walk("node_modules")'
const project = async (vivari, framework) => {
  const files = await (await fetch(\`/base/\${framework}.json\`)).json()
  await vivari.fs.rm(APP, { recursive: true, force: true })
  await vivari.fs.mkdir(APP, { recursive: true })
  await vivari.mount(toTree(files), { mountPoint: APP })
}
const clientBuilds = async (vivari) => ((await vivari.fs.exists(CLIENT)) ? await vivari.fs.readdir(CLIENT) : []).filter((name) => /^[0-9a-f]{16}\\.json$/.test(name))
const cacheNames = async (vivari) => ((await vivari.fs.exists(CACHES)) ? await vivari.fs.readdir(CACHES) : [])
const warm = async (vivari) => {
  let stop = () => {}
  const listening = new Promise((resolve) => {
    stop = vivari.on("server-ready", (port) => {
      if (port === 3000) resolve("ready")
    })
  })
  const started = performance.now()
  const dev = await vivari.spawn("bun", ["node_modules/hamur/bin/hamur.ts", "dev"], { cwd: APP })
  const output = dev.output.text()
  let result
  try {
    const first = await Promise.race([listening, dev.exit, new Promise((resolve) => setTimeout(() => resolve("timeout"), 180000))])
    if (first !== "ready")
      result = { code: -1, output: first === "timeout" ? "hamur dev did not listen on port 3000 within 180 s" : \`hamur dev exited with \${first}\` }
    else {
      await vivari.fs.writeFile("/home/user/answer.mjs", ANSWER)
      const answer = await vivari.spawn("bun", ["/home/user/answer.mjs"], { cwd: APP })
      const [answerOutput, answerCode] = await Promise.all([answer.output.text(), answer.exit])
      result = answerCode === 0
        ? { code: 0, devMs: Math.round(performance.now() - started) }
        : { code: -1, output: \`GET / on port 3000 failed with \${answerCode}\\n\${answerOutput}\` }
      // The runtime writes the client build a second after it answered the page.
      for (let tries = 0; answerCode === 0 && tries < 100 && !(await clientBuilds(vivari)).length; tries++)
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
  } finally {
    stop()
    dev.kill()
    await dev.exit
  }
  if (result.code !== 0) result.output += "\\n" + (await output)
  return result
}
window.snapshot = async (framework) => {
  const vivari = await Vivari.boot({ serviceWorkerUrl: false })
  try {
    await project(vivari, framework)
    const started = performance.now()
    const install = await vivari.spawn("bun", ["install"], { cwd: APP })
    const [output, code] = await Promise.all([install.output.text(), install.exit])
    if (code !== 0) return { code, output }
    const installMs = Math.round(performance.now() - started)
    const hamur = JSON.parse(await vivari.fs.readFile(APP + "/node_modules/hamur/package.json", "utf-8")).version
    const lockfiles = {}
    for (const name of ${JSON.stringify(LOCKFILES)})
      if (await vivari.fs.exists(\`\${APP}/\${name}\`)) lockfiles[name] = await vivari.fs.readFile(\`\${APP}/\${name}\`, "utf-8")
    const bytesBefore = (await vivari.exportDeps(APP)).snapshot.byteLength
    // The browser cannot load native addons and does not use package source maps. Keep WebAssembly bindings.
    await vivari.fs.writeFile("/home/user/prune-deps.mjs", PRUNE_DEPS)
    const dropped = await vivari.spawn("bun", ["/home/user/prune-deps.mjs"], { cwd: APP })
    const [dropOutput, dropCode] = await Promise.all([dropped.output.text(), dropped.exit])
    if (dropCode !== 0) return { code: dropCode, output: "pruning dependencies failed\\n" + dropOutput }
    const installed = await cacheNames(vivari)
    const warmed = await warm(vivari)
    if (warmed.code !== 0) return warmed
    for (const name of await cacheNames(vivari))
      if (name !== "vivari" && !installed.includes(name)) await vivari.fs.rm(\`\${CACHES}/\${name}\`, { recursive: true, force: true })
    const entries = (await vivari.fs.exists(CACHE)) ? (await vivari.fs.readdir(CACHE)).filter((name) => /^[0-9a-f]{16}\\.js$/.test(name)) : []
    let cacheBytes = 0
    for (const name of entries) cacheBytes += (await vivari.fs.stat(\`\${CACHE}/\${name}\`)).size
    const clients = await clientBuilds(vivari)
    let clientBytes = 0
    for (const name of clients) clientBytes += (await vivari.fs.stat(\`\${CLIENT}/\${name}\`)).size
    let deps = await vivari.exportDeps(APP)
    if (deps.snapshot.byteLength > ${MAX_ASSET}) {
      // The transform cache is optional. Keep the packages and the client build intact.
      console.log(framework, "snapshot before trimming", deps.snapshot.byteLength, "installed", bytesBefore, "transforms", cacheBytes, "client", clientBytes)
      for (const name of await vivari.fs.readdir(CACHE))
        if (name.endsWith(".js")) await vivari.fs.rm(CACHE + "/" + name)
      deps = await vivari.exportDeps(APP)
      if (deps.snapshot.byteLength > ${MAX_ASSET}) {
        const path = "/home/user/sizes.mjs"
        await vivari.fs.writeFile(path, 'import {readdirSync,statSync} from "node:fs";const files=[];function visit(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const file=dir+"/"+e.name;if(e.isDirectory())visit(file);else if(e.isFile())files.push([statSync(file).size,file])}}visit("node_modules");console.log(files.sort((a,b)=>b[0]-a[0]).slice(0,30))')
        const sizes = await vivari.spawn("bun", [path], {cwd: APP})
        console.log(await sizes.output.text())
      }
    }
    const upload = await fetch(\`/deps/\${framework}.bin\`, { method: "POST", body: deps.snapshot })
    if (!upload.ok) return { code: -1, output: \`the upload of \${framework}.bin answered \${upload.status}\` }
    return {
      code,
      output,
      hamur,
      keys: deps.keys,
      bytes: deps.snapshot.byteLength,
      bytesBefore,
      installMs,
      devMs: warmed.devMs,
      cacheEntries: entries.length,
      cacheBytes,
      clientBuilds: clients.length,
      clientBytes,
      lockfiles,
    }
  } finally {
    vivari.teardown()
  }
}
window.readBack = async (framework) => {
  const vivari = await Vivari.boot({ serviceWorkerUrl: false, depCacheManifest: "/deps/index.json" })
  try {
    await project(vivari, framework)
    return (await vivari.ensureDeps(APP)).status
  } finally {
    vivari.teardown()
  }
}
window.loaded = true
</script>
`

interface Snapshot {
  code: number
  output: string
  hamur?: string
  keys?: string[]
  bytes?: number
  bytesBefore?: number
  installMs?: number
  devMs?: number
  cacheEntries?: number
  cacheBytes?: number
  clientBuilds?: number
  clientBytes?: number
  lockfiles?: Record<string, string>
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const pkg = (await Bun.file(join(root, "package.json")).json()) as { dependencies?: Record<string, string> }
const pinned = pinnedHamur(pkg)

await rm(baseDir, { recursive: true, force: true })
await rm(depsDir, { recursive: true, force: true })
await mkdir(baseDir, { recursive: true })
await mkdir(depsDir, { recursive: true })

const work = await mkdtemp(join(tmpdir(), "play-base-"))
try {
  for (const framework of FRAMEWORKS) {
    const dir = join(work, framework)
    const init = Bun.spawn(
      ["bunx", "hamur", "init", dir, "--framework", framework, "--template", "basic", "--package-manager", "bun"],
      { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, AI_AGENT: "0", HAMUR_FORMAT: "text" } },
    )
    const [out, err, code] = await Promise.all([
      new Response(init.stdout).text(),
      new Response(init.stderr).text(),
      init.exited,
    ])
    if (code !== 0) fail(`hamur init --framework ${framework} exited with ${code}\n${out}${err}`)
    const base = await readBase(dir)
    if (base["package.json"]) base["package.json"] = pinHamur(base["package.json"], pinned)
    await Bun.write(join(baseDir, `${framework}.json`), JSON.stringify(base))
    console.log(`base/${framework}.json: ${Object.keys(base).length} files, hamur ${pinned}`)
  }
} finally {
  await rm(work, { recursive: true, force: true })
}

const serve = () =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const answer = (body: BodyInit | null, init: ResponseInit = {}) =>
        new Response(body, { ...init, headers: { ...ISOLATION, ...(init.headers as Record<string, string>) } })
      const deps = /^\/deps\/([a-z]+\.bin|index\.json)$/.exec(pathname)
      if (request.method === "POST" && deps) {
        await Bun.write(join(depsDir, deps[1]!), await request.arrayBuffer())
        return answer(null, { status: 204 })
      }
      if (pathname === "/") return answer(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } })
      if (pathname === "/vivari.js") return answer(Bun.file(join(runtimeDir, "index.js")))
      if (pathname === "/tree.js")
        return answer(treeModule, { headers: { "content-type": "text/javascript; charset=utf-8" } })
      const asset = /^\/assets\/([\w.-]+\.js)$/.exec(pathname)
      if (asset) return answer(Bun.file(join(runtimeDir, "assets", asset[1]!)))
      const base = /^\/base\/([a-z]+\.json)$/.exec(pathname)
      if (base) return answer(Bun.file(join(baseDir, base[1]!)))
      if (deps) return answer(Bun.file(join(depsDir, deps[1]!)))
      if (pathname === "/vendor/npm-pack.bin") return answer(Bun.file(join(root, "public", "vendor", "npm-pack.bin")))
      return answer("not found", { status: 404 })
    },
  })

const view = new Bun.WebView({ backend: "chrome", console: globalThis.console })
const servers: ReturnType<typeof serve>[] = []
const open = async () => {
  const server = serve()
  servers.push(server)
  await view.navigate(server.url.href)
  for (let tries = 0; !(await view.evaluate<boolean>("window.loaded === true")); tries++) {
    if (tries > 100) fail(`the snapshot page at ${server.url.href} did not load`)
    await Bun.sleep(100)
  }
}

try {
  await open()
  const manifest: Record<string, { asset: string; bytes: number }> = {}
  for (const framework of FRAMEWORKS) {
    const made = await view.evaluate<Snapshot>(`snapshot(${JSON.stringify(framework)})`)
    if ((made.bytes ?? 0) > MAX_ASSET)
      fail(`deps/${framework}.bin is ${made.bytes} bytes; a static file of the platform holds at most ${MAX_ASSET}`)
    if (made.code !== 0 || !made.keys || made.bytes === undefined || !made.lockfiles)
      fail(`the ${framework} base project's dependency snapshot failed with ${made.code}\n${made.output}`)
    if (made.hamur !== pinned)
      fail(`The dependency snapshot of ${framework} has hamur ${made.hamur}; package.json pins ${pinned}.`)
    if (!made.cacheEntries) fail(`hamur dev in the ${framework} base project wrote no transform cache`)
    if (!made.clientBuilds) fail(`hamur dev in the ${framework} base project wrote no client build`)
    // ensureDeps keys a project on its lockfile and the package manager it names: the base carries the lockfile the snapshot was keyed on.
    const basePath = join(baseDir, `${framework}.json`)
    const base = (await Bun.file(basePath).json()) as Record<string, string>
    const files = { ...base, ...made.lockfiles }
    const sorted = Object.fromEntries(
      Object.keys(files)
        .sort()
        .map((path) => [path, files[path]!]),
    )
    await Bun.write(basePath, JSON.stringify(sorted))
    console.log(`base/${framework}.json: with ${Object.keys(made.lockfiles).join(", ") || "no lockfile"}`)
    for (const key of made.keys) manifest[key] = { asset: `${framework}.bin`, bytes: made.bytes }
    console.log(`deps/${framework}.bin: ${made.bytes} bytes, bun install ${made.installMs} ms in the runtime`)
    console.log(
      `deps/${framework}.bin: transform cache ${made.cacheEntries} entries, ${made.cacheBytes} bytes; client build ${made.clientBytes} bytes; the snapshot ${made.bytesBefore} bytes before them, ${made.bytes} after; hamur dev answered / in ${made.devMs} ms`,
    )
  }
  await Bun.write(join(depsDir, "index.json"), JSON.stringify(manifest, null, 2))

  // A new origin has no dependency cache of its own, so a restore there comes from the manifest.
  await open()
  for (const framework of FRAMEWORKS) {
    const status = await view.evaluate<string>(`readBack(${JSON.stringify(framework)})`)
    if (status !== "restored")
      fail(`the ${framework} snapshot read back as "${status}"; ensureDeps should restore it from deps/index.json`)
    console.log(`deps/${framework}.bin: restored from deps/index.json`)
  }
} finally {
  view.close()
  for (const server of servers) server.stop(true)
}
