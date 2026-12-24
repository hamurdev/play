import { afterEach, describe, expect, test } from "bun:test"
import * as nodeFs from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as nodePath from "node:path"
import { basename, dirname, join, relative, resolve } from "node:path"
import { KernelBridge } from "@vivari/core"

const source = await Bun.file(Bun.resolveSync("@vivari/core", import.meta.dir)).text()
const normalizeDomain = new Function(
  `${/function normalizeDomain\(raw\) \{[\s\S]*?\n\}/.exec(source)![0]}; return normalizeDomain`,
)() as (raw: string | undefined) => string | undefined

const assets = join(dirname(Bun.resolveSync("@vivari/core", import.meta.dir)), "assets")
const asset = async (pattern: string) => {
  const [name] = await Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: assets }))
  return Bun.file(join(assets, name!)).text()
}
const hamurSource = dirname(Bun.resolveSync("hamur", import.meta.dir))
const { MIN_BUN, bunRefusal } = (await import(join(hamurSource, "shared/runtimes.ts"))) as {
  MIN_BUN: string
  bunRefusal: (version: string) => Error | undefined
}
const { followHotUpdates, devTickKey } = (await import(join(hamurSource, "runtime/hot-updates.ts"))) as {
  followHotUpdates: () => { idle(): boolean; stop(): void }
  devTickKey: () => string
}

const worker = await asset("process-worker-*.js")
const between = (from: string, to: string) => {
  const start = worker.indexOf(from)
  return worker.slice(start, worker.indexOf(to, start))
}
const region = (name: string) => between(`//#region ${name}\n`, "//#endregion")
const BUN_REVISION = /const BUN_REVISION = "([^"]+)";/.exec(worker)![1]!
const HMR_BUILD = Symbol.for("vivari.bun.build.hmr")

interface Socket {
  write(frame: Uint8Array): void
  on(): void
  end(): void
  destroy(): void
}
interface HtmlPages {
  serve(bundle: { index: string }, mode: { development: boolean; hmr: boolean }): Promise<Response>
  addClient(socket: Socket, url?: string): void
  asset(pathname: string): Response | null
  close(): void
}
interface HotModule {
  on(event: string, listener: () => void): void
}
type Runtime = { hot(id: string): HotModule }
type Def = { deps: Record<string, string>; file: string; dir: string; fn: (...args: unknown[]) => void }

const { HMR_RUNTIME, HMR_CLIENT_SOURCE, updateChunk, createHtmlPages } = new Function(
  "HMR_BUILD",
  "contentHash",
  "BUN_REVISION",
  "setTimeout",
  `${region("../runtime/builtins/bun-hmr.js")}
${region("../runtime/transform-cache.js")}
${between("const LIVE_RELOAD_CLIENT", "//#endregion")}
return { HMR_RUNTIME, HMR_CLIENT_SOURCE, updateChunk, createHtmlPages };`,
)(
  HMR_BUILD,
  (text: string) => Bun.hash(text).toString(16),
  BUN_REVISION,
  // The page server's delays, 50 times shorter.
  (run: () => void, ms: number) => setTimeout(run, ms / 50),
) as {
  HMR_RUNTIME: string
  HMR_CLIENT_SOURCE: string
  updateChunk: (update: { entry: string; defs: string[]; files: string[] }) => string
  createHtmlPages: (host: Record<string, unknown>) => HtmlPages
}
const startRuntime = new Function(`return ${HMR_RUNTIME}`)() as (
  defs: Record<string, Def>,
  cache: Record<string, { exports: object }>,
  load: (id: string, reuse?: object) => object,
  entry: string,
) => Runtime

type Message = { type: string; entry?: string; url?: string; files?: string[] }
/** What `server` sends a socket whose page loaded the bundle of `url`. */
const connectTo = (server: HtmlPages, url?: string) => {
  const sent: Message[] = []
  server.addClient(
    {
      write: (frame) =>
        sent.push(
          JSON.parse(new TextDecoder().decode(frame.subarray(frame[1]! < 126 ? 2 : frame[1] === 126 ? 4 : 10))),
        ),
      on() {},
      end() {},
      destroy() {},
    },
    url,
  )
  return sent
}

const define = (id: string, body: string, deps: Record<string, string> = {}) =>
  `__vv_def(${JSON.stringify(id)}, ${JSON.stringify(deps)}, ${JSON.stringify(id)}, "/app", function (exports, require, module, __filename, __dirname, __vv_hot) { ${body} });`

const wildcard = (domain: string) =>
  Object.assign(Object.create(KernelBridge.prototype), {
    previewMode: "wildcard",
    previewToken: "k3f9a2xh",
    wildcardTag: "play",
    wildcardDomain: domain,
  }) as KernelBridge

describe("the runtime patch", () => {
  test.each([
    ["hamur.dev", "hamur.dev"],
    ["HAMUR.dev/x", "hamur.dev"],
    ["https://hamur.dev/", "hamur.dev"],
    ["hamur.localhost:3000", "hamur.localhost:3000"],
    ["http://hamur.localhost:51234", "hamur.localhost:51234"],
    ["hamur.localhost:65535", "hamur.localhost:65535"],
    ["hamur.localhost:0", undefined],
    ["hamur.localhost:65536", undefined],
    ["hamur.localhost:", undefined],
    ["localhost:3000", undefined],
    ["localhost", undefined],
  ])("normalizeDomain(%p) is %p", (raw, domain) => {
    expect(normalizeDomain(raw)).toBe(domain)
  })

  test("a preview URL keeps the domain's port after the domain", () => {
    const local = new URL(wildcard("hamur.localhost:3000").previewUrlFor(3000, "/a?b=1"))
    expect([local.host, local.pathname, local.search]).toEqual([
      "k3f9a2xh--3000-play.hamur.localhost:3000",
      "/a",
      "?b=1",
    ])
    expect(new URL(wildcard("hamur.dev").previewUrlFor(5173)).host).toBe("k3f9a2xh--5173-play.hamur.dev")
  })

  test("a trusted preview origin has the domain's host and port", () => {
    const local = wildcard("hamur.localhost:3000")
    expect(local.isTrustedPreviewOrigin("http://k3f9a2xh--3000-play.hamur.localhost:3000")).toBe(true)
    expect(local.isTrustedPreviewOrigin("http://k3f9a2xh--3000-play.hamur.localhost:4000")).toBe(false)
    expect(local.isTrustedPreviewOrigin("http://k3f9a2xh--3000-play.hamur.localhost")).toBe(false)
    expect(local.isTrustedPreviewOrigin("http://other--3000-play.hamur.localhost:3000")).toBe(false)
    const production = wildcard("hamur.dev")
    expect(production.isTrustedPreviewOrigin("https://k3f9a2xh--3000-play.hamur.dev")).toBe(true)
    expect(production.isTrustedPreviewOrigin("https://k3f9a2xh--3000-play.hamur.dev:8443")).toBe(false)
    expect(production.isTrustedPreviewOrigin("https://k3f9a2xh--3000-play.evil.dev")).toBe(false)
  })
})

describe("the runtime's Bun version", () => {
  test("Bun.version is the oldest Bun Hamur runs on and Bun.revision names the shim", async () => {
    const worker = await asset("process-worker-*.js")
    const version = /const BUN_VERSION = "([^"]+)";/.exec(worker)?.[1]
    expect(version).toBe(MIN_BUN)
    expect(bunRefusal(version!)).toBeUndefined()
    expect(worker).toContain(`const BUN_REVISION = "${MIN_BUN}-vivari";`)
    expect(worker).toMatch(/version: BUN_VERSION,\s+revision: BUN_REVISION,/)
    expect(worker).toContain(`version_with_sha: "v${MIN_BUN} (${MIN_BUN}-vivari)",`)
  })

  test("the bun command reports the same version without the Bun global", async () => {
    expect(await asset("kernel-worker-*.js")).toContain(`const VERSION_FALLBACK = '${MIN_BUN}';`)
  })

  test("no runtime file still claims the shim's original version", async () => {
    const dist = dirname(assets)
    const stale: string[] = []
    for await (const name of new Bun.Glob("**/*.js").scan({ cwd: dist }))
      if ((await Bun.file(join(dist, name)).text()).includes("1.1.34")) stale.push(name)
    expect(stale).toEqual([])
  })
})

describe("the runtime's hot updates", () => {
  const ENTRY = "/app/.hamur/dev/virtual/client.ts"
  const TICK = "/app/.hamur/dev/virtual/__tick.ts"
  const PAGE = "/app/app/pages/index.ts"
  const LATER = "/app/app/pages/about.ts"
  const scope = globalThis as unknown as Record<string | symbol, unknown>
  let stop = () => {}

  afterEach(() => {
    stop()
    delete scope[Symbol.for("bun:hmr")]
    delete scope.__vvBunHmr
    delete scope[devTickKey()]
  })

  /** A page whose bundle ran, with Hamur's hot-update follower installed after it as the client entry does. */
  function openPage() {
    const defs: Record<string, Def> = {}
    const cache: Record<string, { exports: object }> = {}
    new Function(
      "__vv_def",
      [
        define(ENTRY, 'require("./__tick.ts"); require("./pages/index.ts");', {
          "./__tick.ts": TICK,
          "./pages/index.ts": PAGE,
          "./pages/about.ts": LATER,
        }),
        define(TICK, `globalThis[${JSON.stringify(devTickKey())}] = true; __vv_hot.accept();`),
        define(PAGE, '__vv_hot.accept(); exports.title = "Home";'),
        define(LATER, 'exports.title = "About";'),
      ].join("\n"),
    )((id: string, deps: Record<string, string>, file: string, dir: string, fn: Def["fn"]) => {
      defs[id] = { deps, file, dir, fn }
    })
    let runtime: Runtime | undefined
    const load = (id: string, reuse?: object): object => {
      const def = defs[id]!
      const module = (cache[id] = { exports: reuse ?? {} })
      const require = (spec: string) => cache[def.deps[spec]!]?.exports ?? load(def.deps[spec]!)
      def.fn.call(module.exports, module.exports, require, module, def.file, def.dir, runtime!.hot(id))
      return module.exports
    }
    runtime = startRuntime(defs, cache, load, ENTRY)
    load(ENTRY)
    const hot = followHotUpdates()
    stop = hot.stop
    const idle: boolean[] = []
    runtime.hot("/app/listener.ts").on("bun:beforeUpdate", () => idle.push(hot.idle()))
    const send = (...modules: [id: string, body: string][]) =>
      new Function(
        updateChunk({
          entry: ENTRY,
          defs: modules.map(([id, body]) => define(id, body)),
          files: modules.map(([id]) => relative("/app", id)),
        }),
      )()
    return { cache, idle, send }
  }

  test("an update goes through Bun's hook with each module's code, and bun:beforeUpdate runs inside it", async () => {
    const page = openPage()
    page.send([TICK, `globalThis[${JSON.stringify(devTickKey())}] = true; __vv_hot.accept(); /* tick 1 */`])
    expect(page.idle).toEqual([true])
    await Bun.sleep(10)
    page.send([PAGE, '__vv_hot.accept(); exports.title = "Edited";'])
    expect(page.idle).toEqual([true, false])
    await Bun.sleep(10)
    expect(page.cache[PAGE]!.exports).toEqual({ title: "Edited" })
  })

  test("bun:beforeUpdate comes also for an update of a module the page has not run", () => {
    const page = openPage()
    page.send([LATER, 'exports.title = "Later";'])
    expect(page.idle).toEqual([false])
    expect(page.cache[LATER]).toBeUndefined()
  })
})

describe("the runtime's page server", () => {
  const MAIN = "/app/main.ts"
  const PAGE = "/app/page.ts"
  const TICK = "/app/__tick.ts"
  const index = "/app/index.html"
  const mode = { development: true, hmr: true }

  /** A page server over in-memory files; `during` runs inside the next build, after it has read the files. */
  function pageServer() {
    const files = new Map([
      [
        index,
        { text: '<html><head></head><body><script type="module" src="./main.ts"></script></body></html>', mtime: 1 },
      ],
      [MAIN, { text: 'require("./__tick.ts"); require("./page.ts");', mtime: 1 }],
      [TICK, { text: "/* tick 0 */", mtime: 1 }],
      [PAGE, { text: 'exports.title = "Home";', mtime: 1 }],
    ])
    const save = (file: string, text: string) => files.set(file, { text, mtime: files.get(file)!.mtime + 1 })
    const watchers: (() => void)[] = []
    let during = () => {}
    const build = async () => {
      const defs = [MAIN, TICK, PAGE].map((id) => ({ id, file: id, text: define(id, files.get(id)!.text) }))
      during()
      during = () => {}
      await Bun.sleep(1)
      const code = defs.map(({ text }) => text).join("\n")
      return {
        success: true,
        logs: [],
        metafile: { inputs: { "main.ts": {}, "__tick.ts": {}, "page.ts": {} } },
        outputs: [
          {
            kind: "entry-point",
            hash: Bun.hash(code).toString(16),
            text: async () => code,
            [HMR_BUILD]: { entry: MAIN, defs },
          },
        ],
      }
    }
    const server = createHtmlPages({
      build,
      fs: {
        readFileSync: (file: string) => files.get(file)!.text,
        statSync: (file: string) => ({ mtimeMs: files.get(file)?.mtime ?? -1 }),
        watch: (_file: string, listener: () => void) => {
          watchers.push(listener)
          return { unref() {}, on() {}, close() {} }
        },
      },
      path: { basename, dirname, join, relative, resolve },
      cwd: "/app",
      bunfig: { dir: "/app", plugins: [], define: {} },
      loadPlugin: () => undefined,
      warn: () => {},
    })
    const serve = async () => /src="([^"]+)"/.exec(await (await server.serve({ index }, mode)).text())![1]!
    const connect = (url?: string) => connectTo(server, url)
    const rebuild = async () => {
      for (const listener of watchers) listener()
      await Bun.sleep(100)
    }
    const update = (...files: string[]) => ({
      type: "update",
      entry: MAIN,
      url: expect.stringMatching(/^\/_bun\/hmr-update\//),
      files,
    })
    return { server, save, serve, connect, rebuild, update, inBuild: (fn: () => void) => (during = fn) }
  }

  test("a request for a page saved since its build sends the open pages that save's update", async () => {
    const page = pageServer()
    await page.serve()
    const sent = page.connect()

    page.save(PAGE, 'exports.title = "Edited";')
    await page.serve()
    expect(sent).toEqual([page.update("page.ts")])
    expect(await page.server.asset(sent[0]!.url!)!.text()).toContain('exports.title = "Edited";')

    await page.rebuild()
    expect(sent).toHaveLength(1)
    page.server.close()
  })

  test("a file saved while a request builds the page is sent by the next rebuild", async () => {
    const page = pageServer()
    const sent = page.connect(`/_bun/hmr?script=${encodeURIComponent(await page.serve())}`)

    page.save(PAGE, 'exports.title = "Edited";')
    page.inBuild(() => page.save(TICK, "/* tick 1 */"))
    await page.serve()
    expect(sent).toEqual([page.update("page.ts")])

    await page.rebuild()
    expect(sent).toEqual([page.update("page.ts"), page.update("__tick.ts")])
    page.server.close()
  })

  test("a socket that opens after a rebuild is sent every module changed since the bundle its page loaded", async () => {
    const page = pageServer()
    const script = await page.serve()

    page.save(PAGE, 'exports.title = "Edited";')
    await page.rebuild()
    page.save(TICK, "/* tick 1 */")
    await page.serve()
    const sent = page.connect(`/_bun/hmr?script=${encodeURIComponent(script)}`)
    expect(sent).toEqual([page.update("__tick.ts", "page.ts")])
    expect(await page.server.asset(sent[0]!.url!)!.text()).toContain('exports.title = "Edited";')

    page.save(TICK, "/* tick 2 */")
    await page.rebuild()
    expect(sent).toEqual([page.update("__tick.ts", "page.ts"), page.update("__tick.ts")])
    page.server.close()
  })

  test("a page's socket names the bundle the page loaded", () => {
    const scope = globalThis as unknown as Record<string, unknown>
    const opened: string[] = []
    const saved = { WebSocket: scope.WebSocket, location: scope.location }
    scope.WebSocket = class {
      constructor(url: string) {
        opened.push(url)
      }
    }
    scope.location = { protocol: "http:", host: "k3f9a2xh--3000-play.hamur.localhost:3000", pathname: "/" }
    try {
      new Function(`return ${HMR_CLIENT_SOURCE}`)()(
        "http://k3f9a2xh--3000-play.hamur.localhost:3000/_bun/client/client-5f2a.js",
        "/_bun/hmr",
      )
    } finally {
      Object.assign(scope, saved)
      delete scope.__vvBunLiveReload
    }
    expect(opened).toEqual([
      "ws://k3f9a2xh--3000-play.hamur.localhost:3000/_bun/hmr?script=%2F_bun%2Fclient%2Fclient-5f2a.js",
    ])
  })
})

type Exports = Record<string, unknown>
type PluginBuild = {
  onLoad(
    constraints: { filter: RegExp },
    load: (args: { path: string }) => Promise<{ contents: string; loader: string }>,
  ): void
}
type ModuleSystem = {
  makeRequire(fromDir: string): (request: string) => Exports
  resolveFilename(request: string, fromDir: string, conditions?: string[]): { builtin: boolean; id: string }
}
const transforms: string[] = []
const { createModuleSystem, fnv1a64, runtimePlugins, transformCacheFile, transformCacheStats } = new Function(
  "BUN_REVISION",
  "findTsconfigCompilerOptions",
  "jsxOptionsFromTsconfig",
  "nativeAddonError",
  "HTMLBundle",
  "maybePatchEsbuildInProcess",
  "maybePatchPnpmStoreAliases",
  "maybePatchLibsqlNative",
  "maybeTranspileTypeScript",
  `${[
    "../runtime/node/vendor/es-module-lexer.js",
    "../runtime/file-url.js",
    "../runtime/esm.js",
    "../runtime/transform-cache.js",
    "../runtime/module.js",
  ]
    .map(region)
    .join("\n")}
${between("var PluginHost = class", "/**\n* Build the `Bun.build`")}
return { createModuleSystem, fnv1a64, runtimePlugins, transformCacheFile, transformCacheStats };`,
)(
  BUN_REVISION,
  () => null,
  () => ({ jsx: "automatic" }),
  (file: string) => new Error(file),
  class {},
  () => null,
  () => null,
  () => null,
  (_source: string, filename: string) => {
    transforms.push(filename)
    return null
  },
) as {
  createModuleSystem: (host: Record<string, unknown>) => ModuleSystem
  fnv1a64: (text: string) => string
  runtimePlugins: {
    onLoadHooks: unknown[]
    register(plugin: { name: string; setup(build: PluginBuild): void }, config: object): void
  }
  transformCacheFile: (filename: string, options: unknown, source: string) => string | null
  transformCacheStats: { hits: number; misses: number; writes: number; live: number }
}

/** One process's loader: a new module registry over `fs`. */
const moduleSystem = (dir: string, fs: object = nodeFs) =>
  createModuleSystem({
    fs,
    path: nodePath,
    builtins: {},
    process: { env: {}, argv: [], cwd: () => dir },
    globals: {},
    nodeModules: undefined,
  })

const dirs: string[] = []
const project = async (files: Record<string, string>) => {
  const dir = nodeFs.realpathSync(await mkdtemp(join(tmpdir(), "runtime-patch-")))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await Bun.write(join(dir, path), text)
  }
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe("the runtime's transform cache", () => {
  const writes: string[] = []
  const countedFs = {
    ...nodeFs,
    writeFileSync: (...args: Parameters<typeof nodeFs.writeFileSync>) => {
      writes.push(String(args[0]))
      nodeFs.writeFileSync(...args)
    },
    renameSync: (...args: Parameters<typeof nodeFs.renameSync>) => {
      writes.push(String(args[1]))
      nodeFs.renameSync(...args)
    },
    mkdirSync: (...args: Parameters<typeof nodeFs.mkdirSync>) => {
      writes.push(String(args[0]))
      return nodeFs.mkdirSync(...args)
    },
  }
  /** One process's loader: a new module registry over the real file system. */
  const load = (dir: string, file: string) => {
    transforms.length = 0
    writes.length = 0
    return { ...moduleSystem(dir, countedFs).makeRequire(dir)(join(dir, file)) }
  }
  const cached = (dir: string) => {
    const folder = join(dir, "node_modules", ".cache", "vivari")
    return nodeFs.existsSync(folder) ? nodeFs.readdirSync(folder).sort() : []
  }
  const scope = globalThis as unknown as Record<string, unknown>

  afterEach(() => {
    delete scope.__vvDebugHook
  })

  const LIB = {
    "node_modules/lib/index.js": 'import { b } from "./b.js"; export const a = b + 1; export default "lib";',
    "node_modules/lib/b.js": "export const b = 1;",
    "node_modules/lib/c.cjs": "module.exports = { c: require('./b.js').b + 2 };",
  }

  test("the key is the FNV-1a 64 of the revision, the path, the JSX options and the source", () => {
    expect(fnv1a64("")).toBe("cbf29ce484222325")
    expect(fnv1a64("a")).toBe("af63dc4c8601ec8c")
    expect(fnv1a64("foobar")).toBe("85944171f73967e8")
    const file = "/home/user/app/node_modules/hamur/src/index.ts"
    expect(transformCacheFile(file, { jsx: "automatic" }, "export {}")).toBe(
      `/home/user/app/node_modules/.cache/vivari/${fnv1a64(`${BUN_REVISION}\0${file}\0{"jsx":"automatic"}\0export {}`)}.js`,
    )
    expect(transformCacheFile("/home/user/app/server/index.ts", { jsx: "automatic" }, "export {}")).toBeNull()
  })

  test("a module of node_modules loaded again writes nothing, is not transformed and gives the same exports", async () => {
    const dir = await project(LIB)
    const first = load(dir, "node_modules/lib/index.js")
    expect(first).toEqual({ a: 2, default: "lib" })
    expect(transforms).toHaveLength(2)
    expect(writes.length).toBeGreaterThan(0)
    const entries = cached(dir)
    expect(entries).toHaveLength(2)
    expect(entries.every((name) => /^[0-9a-f]{16}\.js$/.test(name))).toBe(true)
    for (const name of entries)
      expect(nodeFs.readFileSync(join(dir, "node_modules", ".cache", "vivari", name), "utf8")).toStartWith("//esm ")

    const second = load(dir, "node_modules/lib/index.js")
    expect(writes).toEqual([])
    expect(transforms).toEqual([])
    expect(second).toEqual(first)

    expect(load(dir, "node_modules/lib/c.cjs")).toEqual({ c: 3 })
    expect(cached(dir)).toHaveLength(3)
    expect(load(dir, "node_modules/lib/c.cjs")).toEqual({ c: 3 })
    expect(writes).toEqual([])
  })

  test("the counters say what each load found in the cache", async () => {
    const dir = await project(LIB)
    const counted = (work: () => void) => {
      const { hits, misses, writes } = transformCacheStats
      work()
      return {
        hits: transformCacheStats.hits - hits,
        misses: transformCacheStats.misses - misses,
        writes: transformCacheStats.writes - writes,
      }
    }
    expect(counted(() => load(dir, "node_modules/lib/index.js"))).toEqual({ hits: 0, misses: 2, writes: 2 })
    expect(counted(() => load(dir, "node_modules/lib/index.js"))).toEqual({ hits: 2, misses: 0, writes: 0 })
  })

  test("a changed source is a miss", async () => {
    const dir = await project(LIB)
    load(dir, "node_modules/lib/index.js")
    const before = cached(dir)
    await Bun.write(join(dir, "node_modules/lib/b.js"), "export const b = 10;")

    expect(load(dir, "node_modules/lib/index.js")).toEqual({ a: 11, default: "lib" })
    expect(transforms).toEqual([join(dir, "node_modules/lib/b.js")])
    expect(cached(dir)).toHaveLength(before.length + 1)
  })

  test("a file outside node_modules is never cached", async () => {
    const dir = await project({ "app.js": "export const app = 2;", ...LIB })
    expect(load(dir, "app.js")).toEqual({ app: 2 })
    expect(load(dir, "app.js")).toEqual({ app: 2 })
    expect(transforms).toEqual([join(dir, "app.js")])
    expect(writes).toEqual([])
    expect(nodeFs.existsSync(join(dir, "node_modules", ".cache"))).toBe(false)
  })

  test("a file the debugger instruments is not cached", async () => {
    const dir = await project(LIB)
    const instrumented: string[] = []
    scope.__vvDebugHook = {
      shouldInstrument: (filename: string) => filename.endsWith("/b.js"),
      instrument: (source: string, filename: string) => {
        instrumented.push(filename)
        return source
      },
    }
    expect(load(dir, "node_modules/lib/index.js")).toEqual({ a: 2, default: "lib" })
    expect(load(dir, "node_modules/lib/index.js")).toEqual({ a: 2, default: "lib" })
    expect(transforms).toEqual([join(dir, "node_modules/lib/b.js")])
    expect(instrumented).toHaveLength(2)
    expect(cached(dir)).toHaveLength(1)
  })
})

describe("the runtime's client build cache", () => {
  const INDEX = ".hamur/index.html"
  const FILES = {
    "package.json": "{}",
    [INDEX]: '<html><head></head><body><script type="module" src="./entry.ts"></script></body></html>',
    ".hamur/entry.ts": 'require("../app/page.ts");',
    "app/page.ts": 'exports.title = "Home";',
    "node_modules/lib/index.js": "exports.lib = 1;",
  }
  const SOURCES = [".hamur/entry.ts", "app/page.ts", "node_modules/lib/index.js"]
  const servers: HtmlPages[] = []

  afterEach(() => {
    for (const server of servers.splice(0)) server.close()
  })

  const until = async (what: string, done: () => boolean) => {
    for (let tries = 0; !done(); tries++) {
      if (tries > 200) throw new Error(what)
      await Bun.sleep(5)
    }
  }
  const cacheDir = (dir: string) => join(dir, "node_modules/.cache/vivari/client")
  const entries = (dir: string) => (nodeFs.existsSync(cacheDir(dir)) ? nodeFs.readdirSync(cacheDir(dir)) : [])

  /** One start of the page server over the files of `dir`, with a build that puts each file's text in the bundle; `learn` runs for each module the plugins are asked again. */
  function start(dir: string, cwd = dir, learn: () => Promise<unknown> = () => Bun.sleep(1)) {
    const read = (path: string) => nodeFs.readFileSync(join(dir, path), "utf8")
    const watchers: (() => void)[] = []
    const learned: string[] = []
    let builds = 0
    const build = async (options: Record<symbol, unknown>) => {
      const hot = options[HMR_BUILD] as true | { learned: string[]; wanted(): boolean }
      if (hot !== true) {
        for (const path of hot.learned) {
          if (!hot.wanted()) return
          learned.push(path)
          await learn()
        }
        return
      }
      builds++
      const defs = SOURCES.map((path) => ({
        id: join(dir, path),
        file: join(dir, path),
        text: define(path, read(path)),
      }))
      const map = { version: 3, sources: SOURCES, sourcesContent: SOURCES.map(read), mappings: "AAAA", names: [] }
      await Bun.sleep(1)
      const code = ["var head;", ...defs.map(({ text }) => text), "var tail;", ""].join("\n")
      return {
        success: true,
        logs: [],
        metafile: { inputs: Object.fromEntries(SOURCES.map((path) => [relative(cwd, join(dir, path)), {}])) },
        outputs: [
          {
            kind: "entry-point",
            path: relative(cwd, join(dir, "entry.js")),
            hash: Bun.hash(code).toString(16),
            text: async () => code,
            sourcemap: { text: async () => JSON.stringify(map) },
            [HMR_BUILD]: { entry: SOURCES[0], defs, learned: SOURCES },
          },
        ],
      }
    }
    const server = createHtmlPages({
      build,
      fs: {
        ...nodeFs,
        watch: (_file: string, listener: () => void) => {
          watchers.push(listener)
          return { unref() {}, on() {}, close() {} }
        },
      },
      path: nodePath,
      cwd,
      bunfig: { dir: cwd, plugins: [], define: {} },
      loadPlugin: () => undefined,
      warn: () => {},
    })
    servers.push(server)
    const serve = async () =>
      /src="([^"]+)"/.exec(
        await (await server.serve({ index: join(dir, INDEX) }, { development: true, hmr: true })).text(),
      )![1]!
    return { server, serve, learned, builds: () => builds, changed: () => watchers.forEach((listener) => listener()) }
  }

  /** A project whose first start stored its build. */
  const stored = async (files: Record<string, string> = FILES, app = "") => {
    const dir = await project(files)
    const first = start(dir, join(dir, app))
    const url = await first.serve()
    await until("the first start stored no build", () => entries(dir).length === 1)
    return { dir, url, code: await first.server.asset(url)!.text(), file: join(cacheDir(dir), entries(dir)[0]!) }
  }

  test("a second start with the same files answers with the stored build", async () => {
    const { dir, url, code, file } = await stored()
    expect(basename(file)).toMatch(/^[0-9a-f]{16}\.json$/)
    const second = start(dir)
    expect(await second.serve()).toBe(url)
    expect(second.builds()).toBe(0)
    expect(await second.server.asset(url)!.text()).toBe(code)
  })

  test("behind a stored answer the plugins learn its modules again, with no build", async () => {
    const { dir } = await stored()
    const second = start(dir)
    const sent = connectTo(second.server, `/_bun/hmr?script=${encodeURIComponent(await second.serve())}`)
    await until("the plugins were not asked", () => second.learned.length > 0)
    second.changed()
    await until("the plugins did not learn every module", () => second.learned.length === SOURCES.length)
    await Bun.sleep(50)
    await second.serve()
    expect(second.learned).toEqual(SOURCES)
    expect(second.builds()).toBe(0)
    expect(sent).toEqual([])
    expect(entries(dir)).toHaveLength(1)
  })

  test.each<[string, (dir: string) => unknown]>([
    ["changed", (dir) => Bun.write(join(dir, "app/page.ts"), 'exports.title = "Edited";')],
    ["added", (dir) => Bun.write(join(dir, "app/about.ts"), "")],
    ["removed", (dir) => rm(join(dir, "README.md"))],
  ])("a start with one %s project file builds", async (_what, change) => {
    const { dir } = await stored({ ...FILES, "README.md": "# app" })
    await change(dir)
    const second = start(dir)
    await second.serve()
    expect(second.builds()).toBe(1)
  })

  test("a changed file of the workspace outside the app builds", async () => {
    const files = { ...FILES, "apps/web/package.json": "{}", "packages/ui/index.ts": "" }
    const { dir } = await stored(files, "apps/web")
    const same = start(dir, join(dir, "apps/web"))
    await same.serve()
    expect(same.builds()).toBe(0)
    await Bun.write(join(dir, "packages/ui/index.ts"), "export {}")
    const second = start(dir, join(dir, "apps/web"))
    await second.serve()
    expect(second.builds()).toBe(1)
  })

  test("the file hamur dev probes its watches with is no change", async () => {
    const { dir } = await stored()
    for (const path of [".hamur-probe", "app/.hamur-probe"]) await Bun.write(join(dir, path), "")
    const second = start(dir)
    await second.serve()
    expect(second.builds()).toBe(0)
  })

  test("an edit right after a stored answer is built in place of the learning, reaches the open socket and is not stored", async () => {
    const { dir } = await stored()
    const second = start(dir)
    const sent = connectTo(second.server, `/_bun/hmr?script=${encodeURIComponent(await second.serve())}`)
    nodeFs.writeFileSync(join(dir, "app/page.ts"), 'exports.title = "Edited";')
    second.changed()
    await until("the edit did not reach the socket", () => sent.length > 0)
    expect(sent).toEqual([
      {
        type: "update",
        entry: SOURCES[0],
        url: expect.stringMatching(/^\/_bun\/hmr-update\//),
        files: ["app/page.ts"],
      },
    ])
    expect(await second.server.asset(sent[0]!.url!)!.text()).toContain('exports.title = "Edited";')
    await Bun.sleep(50)
    expect(second.builds()).toBe(1)
    expect(second.learned).toEqual([])
    expect(entries(dir)).toHaveLength(1)
  })

  test("an edit while the plugins learn waits for the module they are at and no other", async () => {
    const { dir } = await stored()
    const module = Promise.withResolvers<void>()
    const second = start(dir, dir, () => module.promise)
    const sent = connectTo(second.server, `/_bun/hmr?script=${encodeURIComponent(await second.serve())}`)
    await until("the plugins were not asked", () => second.learned.length === 1)
    await Bun.write(join(dir, "app/page.ts"), 'exports.title = "Edited";')
    second.changed()
    await Bun.sleep(20)
    expect(second.builds()).toBe(0)
    module.resolve()
    await until("the edit did not reach the socket", () => sent.length > 0)
    expect(sent.map(({ files }) => files)).toEqual([["app/page.ts"]])
    expect(second.learned).toEqual([SOURCES[0]!])
    expect(second.builds()).toBe(1)
  })

  test.each<[string, (file: string, dir: string) => unknown]>([
    ["that does not parse", (file) => Bun.write(file, nodeFs.readFileSync(file, "utf8").slice(0, -20))],
    ["that is no build", (file) => Bun.write(file, "{}")],
    [
      "that names an input that is gone",
      (file, dir) => {
        const entry = JSON.parse(nodeFs.readFileSync(file, "utf8")) as { inputs: [string, null][] }
        entry.inputs.push([join(dir, "node_modules/gone/index.js"), null])
        return Bun.write(file, JSON.stringify(entry))
      },
    ],
    ["whose generated input differs", (_file, dir) => Bun.write(join(dir, ".hamur/entry.ts"), "exports.other = 1;")],
  ])("an entry %s is a miss", async (_what, damage) => {
    const { dir, file } = await stored()
    await damage(file, dir)
    const second = start(dir)
    const url = await second.serve()
    expect(second.builds()).toBe(1)
    expect(second.server.asset(url)).not.toBeNull()
  })

  test("an entry holds no source text of a file, and the page's map has it when it is asked for", async () => {
    const { dir, url, code, file } = await stored()
    const { scripts } = JSON.parse(nodeFs.readFileSync(file, "utf8")) as {
      scripts: { map: { json: { sourcesContent: (string | null)[] } } }[]
    }
    expect(scripts[0]!.map.json.sourcesContent).toEqual([null, null, null])
    expect(code).toEndWith(`//# sourceMappingURL=${url}.map\n`)

    const second = start(dir)
    await second.serve()
    expect(await second.server.asset(`${url}.map`)!.json()).toEqual({
      version: 3,
      sources: SOURCES,
      sourcesContent: SOURCES.map((path) => FILES[path as keyof typeof FILES]),
      mappings: "AAAA",
      names: [],
    })
  })
})

describe("the runtime's ESM rewrite", () => {
  test("an import that names a binding from keeps every binding of its statement", async () => {
    const dir = await project({
      "signals.js": "export class NotReadyError extends Error {}\nexport const from = (value) => [value];\n",
      "server.js": [
        'import { NotReadyError, from as from$1 } from "./signals.js";',
        'export { NotReadyError } from "./signals.js";',
        "export const pending = (error) => error instanceof NotReadyError;",
        "export const listed = from$1(1);",
      ].join("\n"),
    })
    const server = moduleSystem(dir).makeRequire(dir)(join(dir, "server.js")) as {
      NotReadyError: new () => Error
      pending(error: unknown): boolean
      listed: unknown
    }
    expect(server.listed).toEqual([1])
    expect(server.pending(new server.NotReadyError())).toBe(true)
    expect(server.pending(new Error())).toBe(false)
  })

  const ASSIGNED = {
    "node_modules/ui/package.json": JSON.stringify({
      name: "ui",
      exports: { ".": "./index.js", "./reader": "./reader.js" },
    }),
    "node_modules/ui/context.js": "export let current = null;\nexport function set(value) {\n  current = value;\n}\n",
    "node_modules/ui/index.js": 'export { current, set } from "./context.js";\n',
    "node_modules/ui/reader.js": 'import { current } from "./context.js";\nexport const read = () => current;\n',
    "entry.js": [
      'import { current, set } from "ui";',
      'import { read } from "ui/reader";',
      "set(1);",
      "export const seen = [current, read()];",
    ].join("\n"),
  }
  /** What the entry of `dir` sees in a new process's loader. */
  const seen = (dir: string) => (moduleSystem(dir).makeRequire(dir)(join(dir, "entry.js")) as { seen: unknown }).seen

  test("an import reads a binding its module assigns later, directly or through a re-export", async () => {
    expect(seen(await project(ASSIGNED))).toEqual([1, 1])
  })

  test("a load from the transform cache reads the assigned binding too", async () => {
    const dir = await project(ASSIGNED)
    seen(dir)
    const hits = transformCacheStats.hits
    expect(seen(dir)).toEqual([1, 1])
    expect(transformCacheStats.hits).toBeGreaterThan(hits)
  })

  test("a module compiled live is read from beside its cache entry in the next process", async () => {
    const dir = await project(ASSIGNED)
    seen(dir)
    expect(
      nodeFs.readdirSync(join(dir, "node_modules", ".cache", "vivari")).filter((name) => name.endsWith(".live.js")),
    ).toHaveLength(1)
    transforms.length = 0
    expect(seen(dir)).toEqual([1, 1])
    expect(transforms).toEqual([join(dir, "entry.js")])
  })

  test("an import of a const is not compiled live, whatever its module assigns to that name in an inner scope", async () => {
    const dir = await project({
      "node_modules/names/index.js":
        'export const name = "a";\nexport function renamed(value) {\n  let name = value;\n  name += "!";\n  return name;\n}\n',
      "entry.js": 'import { name, renamed } from "names";\nexport const seen = [name, renamed("b")];\n',
    })
    const live = transformCacheStats.live
    expect(seen(dir)).toEqual(["a", "b!"])
    expect(transformCacheStats.live).toBe(live)
  })

  test("a cache entry written before the links were recorded still reads the assigned binding", async () => {
    const dir = await project(ASSIGNED)
    seen(dir)
    const folder = join(dir, "node_modules", ".cache", "vivari")
    for (const name of nodeFs.readdirSync(folder)) {
      const file = join(folder, name)
      const text = nodeFs.readFileSync(file, "utf8")
      const nl = text.indexOf("\n")
      const [, kind, meta] = /^\/\/(esm|cjs) (.*)$/.exec(text.slice(0, nl))!
      const entry = JSON.parse(meta!)
      delete entry.links
      nodeFs.writeFileSync(file, `//${kind} ${JSON.stringify(entry)}${text.slice(nl)}`)
    }
    expect(seen(dir)).toEqual([1, 1])
  })
})

describe("the runtime's Bun.Transpiler", () => {
  const endDeclarations = new Function(
    `${region("../runtime/typescript-transform.js")}
${between("function endDeclarations", "const JSX_PROBE = ")}
return endDeclarations;`,
  )() as (code: string) => string

  test("an exported object literal ends with a semicolon, as Bun prints it", () => {
    const reads = 'export const reads = { post: read(getPost, { slug: param("slug") }) }'
    for (const next of ["export default function Post() {}", "const a = 1", "@Component({})\nclass A {}"])
      expect(endDeclarations(`${reads}\n\n${next}`)).toBe(`${reads};\n\n${next}`)
  })

  test.each([
    'export const reads = { a: "}" };\nconst b = 1',
    "export const meta = { a: 1 }",
    "export const size = { a: 1 }.a\nconst b = 1",
    "export const has = { a: 1 }\nin list",
    "function f() { return { a: 1 }\n}\nconst b = 1",
  ])("leaves %j as it is", (code) => {
    expect(endDeclarations(code)).toBe(code)
  })
})

describe("the runtime's plugins", () => {
  afterEach(() => {
    runtimePlugins.onLoadHooks.length = 0
  })

  const CONFIGS = {
    "count.js": "export const runs = [];\n",
    "base.config.js": 'import { runs } from "./count.js";\nruns.push("base");\nexport default "base";\n',
    "app.config.js":
      'import { runs } from "./count.js";\nimport base from "./base.config.js";\nruns.push("app");\nexport default ["app", base, runs];\n',
    "entry.js": 'export const load = () => import("./app.config.js");\n',
    "entry.cjs": 'exports.load = () => import("./app.config.js");\n',
  }
  /** Registers an async onLoad() for `*.config.js`; the paths it was asked for. */
  const register = (read: (path: string) => Promise<string> = (path) => Bun.file(path).text()) => {
    const asked: string[] = []
    runtimePlugins.register(
      {
        name: "configs",
        setup(build) {
          build.onLoad({ filter: /\.config\.js$/ }, async ({ path }) => {
            asked.push(basename(path))
            return { contents: await read(path), loader: "js" }
          })
        },
      },
      {},
    )
    return asked
  }
  type Entry = { load(): Promise<{ default: unknown }> }

  test.each(["entry.js", "entry.cjs"])(
    "an import() in %s awaits an async onLoad() of the module and of what it imports, and runs each once",
    async (entry) => {
      const dir = await project(CONFIGS)
      const asked = register()
      const { load } = moduleSystem(dir).makeRequire(dir)(join(dir, entry)) as Entry
      expect((await load()).default).toEqual(["app", "base", ["base", "app"]])
      expect(asked).toEqual(["app.config.js", "base.config.js"])
    },
  )

  test("an import() rejects with the error of an async onLoad()", async () => {
    const dir = await project(CONFIGS)
    register(() => Promise.reject(new Error("no such layer")))
    const { load } = moduleSystem(dir).makeRequire(dir)(join(dir, "entry.js")) as Entry
    const failure = await load().then(
      () => undefined,
      (error: Error) => error.message,
    )
    expect(failure).toBe("no such layer")
  })

  test("a require() of a module with an async onLoad() says it cannot await", async () => {
    const dir = await project(CONFIGS)
    register()
    expect(() => moduleSystem(dir).makeRequire(dir)(join(dir, "app.config.js"))).toThrow(
      'onLoad() hook in "configs" returned a Promise',
    )
  })
})

describe("the runtime's Bun.build resolution", () => {
  const { normalizeBuildOptions } = new Function(
    `${between("//#region ../runtime/builtins/bun-build.js\n", "/**\n* Expand a Bun naming template")}
return { normalizeBuildOptions };`,
  )() as {
    normalizeBuildOptions: (
      options: Record<string, unknown>,
      host: { path: typeof nodePath; cwd: string; env?: Record<string, string> },
    ) => { config: { exportConditions: string[] } }
  }
  const PRODUCTION = { "process.env.NODE_ENV": JSON.stringify("production") }
  const UI = {
    "node_modules/ui/package.json": JSON.stringify({
      name: "ui",
      exports: {
        ".": { types: "./index.d.ts", worker: "./server.js", browser: "./client.js", default: "./server.js" },
        "./store": {
          node: { default: "./store-server.js" },
          browser: { development: "./store-dev.js", default: "./store-client.js" },
          default: "./store-client.js",
        },
      },
    }),
    "node_modules/ui/server.js": "",
    "node_modules/ui/client.js": "",
    "node_modules/ui/store-server.js": "",
    "node_modules/ui/store-client.js": "",
    "node_modules/ui/store-dev.js": "",
  }
  /** The files `ui` and `ui/store` resolve to in a build with `options`. */
  const built = async (options: Record<string, unknown>) => {
    const dir = await project(UI)
    const { exportConditions } = normalizeBuildOptions(
      { entrypoints: [join(dir, "entry.js")], ...options },
      { path: nodePath, cwd: dir },
    ).config
    const system = moduleSystem(dir)
    return ["ui", "ui/store"].map((spec) => basename(system.resolveFilename(spec, dir, exportConditions).id))
  }

  test.each([
    ["browser", ["client.js", "store-client.js"]],
    ["bun", ["server.js", "store-server.js"]],
    ["node", ["server.js", "store-server.js"]],
  ])("a %s production build takes the files of its target's conditions", async (target, files) => {
    expect(await built({ target, define: PRODUCTION })).toEqual(files)
  })

  test("a browser build is the default target", async () => {
    expect(await built({ define: PRODUCTION })).toEqual(["client.js", "store-client.js"])
  })

  test("the build's conditions come before its target's", async () => {
    expect(await built({ target: "browser", define: PRODUCTION, conditions: ["development"] })).toEqual([
      "client.js",
      "store-dev.js",
    ])
    expect(await built({ target: "browser", define: PRODUCTION, conditions: "worker" })).toEqual([
      "server.js",
      "store-client.js",
    ])
  })

  const ENV = {
    "node_modules/env/package.json": JSON.stringify({
      name: "env",
      exports: {
        "./development": { development: "./true.js", production: "./false.js", default: "./dev-fallback.js" },
      },
    }),
    "node_modules/env/true.js": "export default true;\n",
    "node_modules/env/false.js": "export default false;\n",
    "node_modules/env/dev-fallback.js":
      "const node_env = globalThis.process?.env?.NODE_ENV;\nexport default node_env && !node_env.startsWith('prod');\n",
  }
  test.each([
    ["no NODE_ENV", {}, {}, "true.js"],
    ["NODE_ENV defined as development", { define: { "process.env.NODE_ENV": '"development"' } }, {}, "true.js"],
    ["NODE_ENV defined as production", { define: PRODUCTION }, {}, "dev-fallback.js"],
    ["NODE_ENV production in the environment", {}, { NODE_ENV: "production" }, "dev-fallback.js"],
    [
      "NODE_ENV defined as development over production in the environment",
      { define: { "process.env.NODE_ENV": "'development'" } },
      { NODE_ENV: "production" },
      "true.js",
    ],
  ])(
    "a build with %s takes the development condition as Bun's does unless it is production",
    async (_, options, env, file) => {
      const dir = await project(ENV)
      const { exportConditions } = normalizeBuildOptions(
        { entrypoints: [join(dir, "entry.js")], target: "bun", ...options },
        { path: nodePath, cwd: dir, env },
      ).config
      expect(basename(moduleSystem(dir).resolveFilename("env/development", dir, exportConditions).id)).toBe(file)
    },
  )

  test("an empty condition is refused", () => {
    expect(() =>
      normalizeBuildOptions(
        { entrypoints: ["/app/entry.js"], conditions: ["browser", ""] },
        { path: nodePath, cwd: "/app" },
      ),
    ).toThrow("Bun.build({ conditions }) must be a string or an array of non-empty strings")
  })

  test("the loader keeps its own conditions", async () => {
    const dir = await project(UI)
    const system = moduleSystem(dir)
    expect(basename(system.resolveFilename("ui", dir).id)).toBe("server.js")
  })
})

describe("the runtime's Bun.build bindings", () => {
  const { createBunBuild, transformCacheStats: buildCache } = new Function(
    "BUN_REVISION",
    "refreshTransform",
    `${["../runtime/node/vendor/es-module-lexer.js", "../runtime/esm.js", "../runtime/transform-cache.js", "../runtime/builtins/bun-hash.js", "../runtime/builtins/bun-hmr.js"].map(region).join("\n")}
${between("//#region ../runtime/builtins/bun-build.js\n", "const LIVE_RELOAD_CLIENT").replace(/import\("\.\/acorn-[^"]+"\)/, "Promise.resolve({ n: { Parser: {} } })")}
return { createBunBuild, transformCacheStats };`,
  )(BUN_REVISION, () => null) as {
    createBunBuild: (host: Record<string, unknown>) => {
      build(options: Record<string | symbol, unknown>): Promise<{
        success: boolean
        logs: { message: string }[]
        outputs: { text(): Promise<string> }[]
      }>
    }
    transformCacheStats: { hits: number }
  }
  const UI = {
    "node_modules/ui/package.json": JSON.stringify({
      name: "ui",
      exports: { ".": "./index.js", "./reader": "./reader.js" },
    }),
    "node_modules/ui/context.js": "export var current = null;\nexport function set(value) {\n  current = value;\n}\n",
    "node_modules/ui/index.js": 'export { current, set } from "./context.js";\n',
    "node_modules/ui/reader.js": 'import { current } from "./context.js";\nexport const read = () => current;\n',
    "entry.js": [
      'import { current, set } from "ui";',
      'import { read } from "ui/reader";',
      "set(1);",
      "export const seen = [current, read()];",
    ].join("\n"),
  }
  /** What the entry of `dir` exports once a bun build of it runs. */
  const run = async (dir: string) => {
    const system = moduleSystem(dir)
    const { build } = createBunBuild({
      lazy: (name: string) => (name === "path" ? nodePath : nodeFs),
      process: { cwd: () => dir },
      warn: () => {},
      resolveFrom: (spec: string, fromDir: string, conditions?: string[]) =>
        system.resolveFilename(spec, fromDir, conditions),
    })
    const result = await build({ entrypoints: [join(dir, "entry.js")], target: "bun", format: "cjs" })
    expect(result.logs.map((log) => log.message)).toEqual([])
    const module = { exports: {} as Record<string, unknown> }
    new Function("module", await result.outputs[0]!.text())(module)
    return module.exports
  }

  test("two specifiers of one package share its module, and an import reads a binding its module assigns later", async () => {
    expect((await run(await project(UI))).seen).toEqual([1, 1])
  })

  test("a build from the transform cache reads the assigned binding too", async () => {
    const dir = await project(UI)
    await run(dir)
    const hits = buildCache.hits
    expect((await run(dir)).seen).toEqual([1, 1])
    expect(buildCache.hits).toBeGreaterThan(hits)
  })

  test("an import with type text is the file's text and never runs it, also from the transform cache", async () => {
    const script = "window.started = true;\n"
    const dir = await project({
      "node_modules/kit/package.json": JSON.stringify({ name: "kit", exports: "./index.js" }),
      "node_modules/kit/start.min.js": script,
      "node_modules/kit/index.js":
        'import START from "./start.min.js" with { type: "text" };\nexport const start = START;\n',
      "entry.js": 'import { start } from "kit";\nexport const seen = start;',
    })
    expect((await run(dir)).seen).toBe(script)
    expect((await run(dir)).seen).toBe(script)
  })

  test("a page's import() of a URL the build cannot know is the browser's own", async () => {
    const dir = await project({
      "entry.js": "const load = (url) => import(url);\nexport const seen = load;",
    })
    const load = (await run(dir)).seen as (url: string) => Promise<{ default: number }>
    const url = "data:text/javascript,export default 7"
    await expect(load(url)).rejects.toThrow("neither bundled nor external")
    const scope = globalThis as { document?: object }
    scope.document = {}
    try {
      expect((await load(url)).default).toBe(7)
    } finally {
      delete scope.document
    }
  })

  test("a Response of a build's output sends its code", async () => {
    const dir = await project({ "entry.js": "export const seen = 1;" })
    const system = moduleSystem(dir)
    const { build } = createBunBuild({
      lazy: (name: string) => (name === "path" ? nodePath : nodeFs),
      process: { cwd: () => dir },
      warn: () => {},
      resolveFrom: (spec: string, fromDir: string, conditions?: string[]) =>
        system.resolveFilename(spec, fromDir, conditions),
    })
    const output = (await build({ entrypoints: [join(dir, "entry.js")] })).outputs[0]!
    expect(output).toBeInstanceOf(Blob)
    const response = new Response(output as unknown as Blob)
    expect(response.headers.get("content-type")).toBe("text/javascript;charset=utf-8")
    expect(await response.text()).toBe(await output.text())
    expect(await output.text()).toContain("seen")
  })

  test("a file imported as text and as code is two modules", async () => {
    const script = "export const value = 1;\n"
    const dir = await project({
      "value.js": script,
      "text.js": "import VALUE from './value.js' with { 'type': 'text' };\nexport const text = VALUE;\n",
      "entry.js":
        'import { text } from "./text.js";\nimport { value } from "./value.js";\nexport const seen = [text, value];',
    })
    expect((await run(dir)).seen).toEqual([script, 1])
  })

  test("an import of a module a plugin made resolves from its onLoad()'s resolveDir, and onResolve() sees its path and namespace", async () => {
    const dir = await project({
      "entry.js": 'export { value } from "virtual:list";',
      "value.js": 'export const value = "root";',
      "deep/value.js": 'export const value = "deep";',
    })
    const system = moduleSystem(dir)
    const { build } = createBunBuild({
      lazy: (name: string) => (name === "path" ? nodePath : nodeFs),
      process: { cwd: () => dir },
      warn: () => {},
      resolveFrom: (spec: string, fromDir: string, conditions?: string[]) =>
        system.resolveFilename(spec, fromDir, conditions),
    })
    const seen: string[] = []
    const plugin: Bun.BunPlugin = {
      name: "list",
      setup(build) {
        for (const namespace of [undefined, "file", "virtual"])
          build.onResolve({ filter: /^\.\/value/, ...(namespace && { namespace }) }, (args) => {
            seen.push(`${namespace ?? "any"}: ${args.path} from ${args.importer} in ${args.namespace}`)
            return undefined
          })
        build.onResolve({ filter: /^virtual:/ }, () => ({ path: "list", namespace: "virtual" }))
        build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
          contents: 'export { value } from "./value.js";',
          loader: "js",
          resolveDir: join(dir, "deep"),
        }))
      },
    }
    const { logs, outputs } = await build({ entrypoints: [join(dir, "entry.js")], plugins: [plugin] })
    expect(logs.map((log) => log.message)).toEqual([])
    const code = await outputs[0]!.text()
    expect(code).toContain('"deep"')
    expect(code).not.toContain('"root"')
    expect(seen).toEqual(["any: ./value.js from list in virtual", "virtual: ./value.js from list in virtual"])
  })

  test("the plugins are asked again what a page's build asked them, until nobody wants it", async () => {
    const dir = await project({
      ...UI,
      "entry.js": 'import "./watched.js";\nimport "virtual:data";\nimport "ui";\nimport "ui/reader";',
      "watched.js": "export {};",
    })
    const system = moduleSystem(dir)
    const { build } = createBunBuild({
      lazy: (name: string) => (name === "path" ? nodePath : nodeFs),
      process: { cwd: () => dir },
      warn: () => {},
      resolveFrom: (spec: string, fromDir: string, conditions?: string[]) =>
        system.resolveFilename(spec, fromDir, conditions),
    })
    const asked: string[] = []
    const plugin: Bun.BunPlugin = {
      name: "asked",
      setup(build) {
        build.onStart(() => void asked.push("start"))
        build.onResolve({ filter: /^virtual:/ }, ({ path }) => {
          asked.push(`resolve ${path}`)
          return { path: "data", namespace: "virtual" }
        })
        build.onLoad({ filter: /^data$/, namespace: "virtual" }, async () => {
          asked.push("load data")
          return { contents: "export const data = 1;", loader: "js" }
        })
        build.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => {
          asked.push(`load ${basename(path)}`)
          return path.endsWith("/reader.js") ? { contents: "export const read = 1;", loader: "js" } : undefined
        })
      },
    }
    const options = { entrypoints: [join(dir, "entry.js")], plugins: [plugin] }
    const { logs, outputs } = await build({ ...options, [HMR_BUILD]: true })
    expect(logs.map((log) => log.message)).toEqual([])
    const { learned } = (outputs[0] as unknown as Record<symbol, { learned: unknown[] }>)[HMR_BUILD]!
    expect(asked).toContain("load index.js")

    const again = async (wanted: () => boolean) => {
      asked.length = 0
      await build({ ...options, [HMR_BUILD]: { learned, wanted } })
      return asked
    }
    const every = ["start", "load entry.js", "load watched.js", "resolve virtual:data", "load data", "load reader.js"]
    expect(await again(() => true)).toEqual(every)
    expect(await again(() => asked.length < 3)).toEqual(every.slice(0, 3))
  })
})
