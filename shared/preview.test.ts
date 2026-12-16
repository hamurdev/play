import { describe, expect, test } from "bun:test"
import { hasPreviewOrigin, navigatedPath, previewDomain } from "./preview.ts"

describe("the preview domain", () => {
  test.each([
    ["localhost", "3000", "hamur.localhost:3000"],
    ["127.0.0.1", "4173", "hamur.localhost:4173"],
    ["[::1]", "3000", "hamur.localhost:3000"],
    ["play.hamur.localhost", "51234", "hamur.localhost:51234"],
    ["LOCALHOST", "3000", "hamur.localhost:3000"],
    ["localhost", "", "hamur.localhost"],
    ["play.hamur.dev", "", "hamur.dev"],
    ["staging.example.com", "", "staging.example.com"],
  ])("a page at %s port %p previews on %s", (hostname, port, domain) => {
    expect(previewDomain(hostname, port)).toBe(domain)
  })
})

describe("the preview origin of port 3000", () => {
  test("is a host of its own under the play tag", () => {
    expect(hasPreviewOrigin("http://k3f9a2xh--3000-play.hamur.localhost:51234/")).toBe(true)
    expect(hasPreviewOrigin("https://k3f9a2xh--3000-play.hamur.dev/about")).toBe(true)
  })

  test("is refused on the page's own origin or a shared one", () => {
    expect(hasPreviewOrigin("/preview/3000/?__vv_kernel=k3f9a2xh")).toBe(false)
    expect(hasPreviewOrigin("https://preview.example.com/preview/3000/")).toBe(false)
    expect(hasPreviewOrigin("https://k3f9a2xh--3000.hamur.dev/")).toBe(false)
  })
})

describe("a navigation of the app's own", () => {
  test("is the path, query and hash the frame reports", () => {
    expect(navigatedPath({ source: "vv-nav", href: "/about?tab=2#team" })).toBe("/about?tab=2#team")
    expect(navigatedPath({ source: "vv-nav", href: "/" })).toBe("/")
  })

  test("is nothing for the runtime's other messages, or a path that leaves the origin", () => {
    expect(navigatedPath({ source: "vv-title", title: "Home" })).toBeUndefined()
    expect(navigatedPath({ type: "vv-ws", dir: "out" })).toBeUndefined()
    expect(navigatedPath({ source: "vv-nav", href: "https://example.com/" })).toBeUndefined()
    expect(navigatedPath({ source: "vv-nav", href: "//example.com/" })).toBeUndefined()
    expect(navigatedPath({ source: "vv-nav" })).toBeUndefined()
    expect(navigatedPath("vv-nav")).toBeUndefined()
    expect(navigatedPath(null)).toBeUndefined()
  })
})
