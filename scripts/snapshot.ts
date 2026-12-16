import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { LOCKFILES } from "../shared/project.ts"
import { readBase } from "./base.ts"

const root = join(import.meta.dir, "..")
const baseDir = join(root, "public", "base")
const depsDir = join(root, "public", "deps")
const runtimeDir = dirname(Bun.resolveSync("@vivari/core", root))

const ISOLATION = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin",
}

const PAGE = `<!doctype html>
<meta charset="utf-8">
<script type="module">
import { Vivari } from "/vivari.js"
const APP = "/home/user/app"
const tree = (files) => {
  const top = {}
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/")
    let dir = top
    for (const part of parts.slice(0, -1)) dir = (dir[part] ??= { directory: {} }).directory
    dir[parts.at(-1)] = { file: { contents: text } }
  }
  return top
}
const project = async (vivari, framework) => {
  const files = await (await fetch(\`/base/\${framework}.json\`)).json()
  await vivari.fs.rm(APP, { recursive: true, force: true })
  await vivari.fs.mkdir(APP, { recursive: true })
  await vivari.mount(tree(files), { mountPoint: APP })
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
    const lockfiles = {}
    for (const name of ${JSON.stringify(LOCKFILES)})
      if (await vivari.fs.exists(\`\${APP}/\${name}\`)) lockfiles[name] = await vivari.fs.readFile(\`\${APP}/\${name}\`, "utf-8")
    const deps = await vivari.exportDeps(APP)
    const upload = await fetch(\`/deps/\${framework}.bin\`, { method: "POST", body: deps.snapshot })
    if (!upload.ok) return { code: -1, output: \`the upload of \${framework}.bin answered \${upload.status}\` }
    return { code, output, keys: deps.keys, bytes: deps.snapshot.byteLength, installMs, lockfiles }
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
  keys?: string[]
  bytes?: number
  installMs?: number
  lockfiles?: Record<string, string>
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const pkg = (await Bun.file(join(root, "package.json")).json()) as { dependencies?: Record<string, string> }
const pinned = pkg.dependencies?.hamur ?? ""
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pinned))
  fail(`package.json pins hamur at "${pinned}"; the playground runs one exact release`)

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
    if (made.code !== 0 || !made.keys || made.bytes === undefined || !made.lockfiles)
      fail(`bun install of the ${framework} base project exited with ${made.code}\n${made.output}`)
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
