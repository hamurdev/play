import { describe, expect, test } from "bun:test"
import { KernelBridge } from "@vivari/core"

const source = await Bun.file(Bun.resolveSync("@vivari/core", import.meta.dir)).text()
const normalizeDomain = new Function(
  `${/function normalizeDomain\(raw\) \{[\s\S]*?\n\}/.exec(source)![0]}; return normalizeDomain`,
)() as (raw: string | undefined) => string | undefined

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
