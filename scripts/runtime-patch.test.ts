import { afterEach, describe, expect, test } from "bun:test"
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
const HMR_BUILD = Symbol.for("vivari.bun.build.hmr")

interface Socket {
  write(frame: Uint8Array): void
  on(): void
  end(): void
  destroy(): void
}
interface HtmlPages {
  serve(bundle: { index: string }, mode: { development: boolean; hmr: boolean }): Promise<Response>
  addClient(socket: Socket): void
  asset(pathname: string): Response | null
  close(): void
}
interface HotModule {
  on(event: string, listener: () => void): void
}
type Runtime = { hot(id: string): HotModule }
type Def = { deps: Record<string, string>; file: string; dir: string; fn: (...args: unknown[]) => void }

const { HMR_RUNTIME, updateChunk, createHtmlPages } = new Function(
  "HMR_BUILD",
  "contentHash",
  `${between("//#region ../runtime/builtins/bun-hmr.js", "//#endregion")}
${between("const LIVE_RELOAD_CLIENT", "//#endregion")}
return { HMR_RUNTIME, updateChunk, createHtmlPages };`,
)(HMR_BUILD, (text: string) => Bun.hash(text).toString(16)) as {
  HMR_RUNTIME: string
  updateChunk: (update: { entry: string; defs: string[]; files: string[] }) => string
  createHtmlPages: (host: Record<string, unknown>) => HtmlPages
}
const startRuntime = new Function(`return ${HMR_RUNTIME}`)() as (
  defs: Record<string, Def>,
  cache: Record<string, { exports: object }>,
  load: (id: string, reuse?: object) => object,
  entry: string,
) => Runtime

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
  test("a request for a page saved since its build sends the open pages that save's update", async () => {
    const MAIN = "/app/main.ts"
    const PAGE = "/app/page.ts"
    const files = new Map([
      [
        "/app/index.html",
        { text: '<html><head></head><body><script type="module" src="./main.ts"></script></body></html>', mtime: 1 },
      ],
      [MAIN, { text: 'require("./page.ts");', mtime: 1 }],
      [PAGE, { text: 'exports.title = "Home";', mtime: 1 }],
    ])
    const watchers: (() => void)[] = []
    const build = async () => {
      const defs = [MAIN, PAGE].map((id) => ({ id, file: id, text: define(id, files.get(id)!.text) }))
      const code = defs.map(({ text }) => text).join("\n")
      return {
        success: true,
        logs: [],
        metafile: { inputs: { "main.ts": {}, "page.ts": {} } },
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
    const mode = { development: true, hmr: true }
    const index = "/app/index.html"
    await server.serve({ index }, mode)
    const sent: { type: string; entry?: string; url?: string; files?: string[] }[] = []
    server.addClient({
      write: (frame) =>
        sent.push(
          JSON.parse(new TextDecoder().decode(frame.subarray(frame[1]! < 126 ? 2 : frame[1] === 126 ? 4 : 10))),
        ),
      on() {},
      end() {},
      destroy() {},
    })

    files.set(PAGE, { text: 'exports.title = "Edited";', mtime: 2 })
    await server.serve({ index }, mode)
    expect(sent).toEqual([
      { type: "update", entry: MAIN, url: expect.stringMatching(/^\/_bun\/hmr-update\//), files: ["page.ts"] },
    ])
    expect(await server.asset(sent[0]!.url!)!.text()).toContain('exports.title = "Edited";')

    for (const listener of watchers) listener()
    await Bun.sleep(100)
    expect(sent).toHaveLength(1)
    server.close()
  })
})
