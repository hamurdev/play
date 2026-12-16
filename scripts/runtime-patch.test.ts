import { describe, expect, test } from "bun:test"
import { dirname, join } from "node:path"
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
const { MIN_BUN, bunRefusal } = (await import(
  join(dirname(Bun.resolveSync("hamur", import.meta.dir)), "shared/runtimes.ts")
)) as { MIN_BUN: string; bunRefusal: (version: string) => Error | undefined }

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
