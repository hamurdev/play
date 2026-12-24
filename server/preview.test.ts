import { describe, expect, test } from "bun:test"
import { createRouteRules, loadHamurConfig } from "hamur/kit"
import type { PipelineContext } from "hamur/pipeline"
import { mountStorage, type StorageDriver } from "hamur/server"
import { DEVTOOLS_SCRIPT, PREVIEW_HEADERS, isPreviewHost, previewOrigins } from "./preview.ts"

const readOnly = () => Promise.reject(new Error("server/assets is read-only"))
const file = (key: string) => Bun.file(`${import.meta.dir}/assets/${key.split(":").join("/")}`)
const assets: StorageDriver = {
  getItem: async (key) => ((await file(key).exists()) ? file(key).bytes() : undefined),
  hasItem: (key) => file(key).exists(),
  getKeys: async () => [...new Bun.Glob("*").scanSync(`${import.meta.dir}/assets`)].sort(),
  setItem: readOnly,
  removeItem: readOnly,
  clear: readOnly,
}
mountStorage("assets:server", assets)

const ctx = {} as PipelineContext
const app = () => Promise.resolve(new Response("the app", { headers: { "content-type": "text/plain" } }))
const worker = () =>
  Promise.resolve(
    new Response("self.addEventListener('fetch', () => {})", { headers: { "content-type": "text/javascript" } }),
  )

const answer = (url: string, next = app) => previewOrigins(new Request(url), ctx, next)

const expectPreviewHeaders = (response: Response) => {
  for (const [name, value] of Object.entries(PREVIEW_HEADERS)) expect(response.headers.get(name)).toBe(value)
}

describe("the preview origins", () => {
  test("any other host goes on to the app", async () => {
    for (const url of ["https://play.hamur.dev/", "http://localhost:3000/sw.js", "https://k3f9a2xh--3000.hamur.dev/"]) {
      const response = await answer(url)
      expect(await response.text()).toBe("the app")
      expect(response.headers.get("cross-origin-embedder-policy")).toBeNull()
    }
  })

  test("the service worker is the app's public file under the preview headers", async () => {
    const response = await answer("http://k3f9a2xh--3000-play.hamur.localhost:51234/sw.js", worker)
    expect(await response.text()).toContain("addEventListener")
    expect(response.headers.get("content-type")).toBe("text/javascript")
    expectPreviewHeaders(response)
  })

  test("the bridge page registers the worker and answers the playground", async () => {
    for (const path of ["/__vv-bridge.html", "/__vv-bridge"]) {
      const response = await answer(
        `https://k3f9a2xh--5173-play.hamur.dev${path}?ide=https%3A%2F%2Fplay.hamur.dev&sw=%2Fsw.js`,
      )
      const html = await response.text()
      expect(html).toContain('tell("vv-bridge-ready")')
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8")
      expectPreviewHeaders(response)
    }
  })

  test("the DevTools script that carries the navigation report is an empty script", async () => {
    const response = await answer(`https://k3f9a2xh--3000-play.hamur.dev${DEVTOOLS_SCRIPT}`)
    expect(await response.text()).toBe("")
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8")
    expectPreviewHeaders(response)
  })

  test("every other path of a preview origin is the boot page", async () => {
    for (const path of ["/", "/__vv-preview-boot.html", "/about?x=1", "/llms.txt"]) {
      const response = await answer(`https://k3f9a2xh--3000-play.hamur.dev${path}`)
      expect(await response.text()).toContain('register("/sw.js", { scope: "/" })')
      expectPreviewHeaders(response)
    }
  })
})

const config = await loadHamurConfig({ rootDir: new URL("..", import.meta.url).pathname })

describe("the route rules", () => {
  const rules = createRouteRules(config.routeRules, false)
  const headersOf = (path: string, host: string) => rules.match(path, { host }).rule.headers ?? {}

  test("frame the page only from its own origin and isolate it", () => {
    for (const host of ["play.hamur.dev", "127.0.0.1", "localhost"]) {
      expect(headersOf("/", host)).toEqual({
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "require-corp",
        "x-frame-options": "SAMEORIGIN",
      })
    }
  })

  test("leave every answer of a preview origin to the preview headers", () => {
    for (const host of ["k3f9a2xh--3000-play.hamur.dev", "3x4c01--3000-play.hamur.localhost"]) {
      expect(isPreviewHost(host)).toBe(true)
      for (const path of ["/", "/__vv-bridge.html", "/sw.js"]) expect(headersOf(path, host)).toEqual({})
    }
  })

  test("give the runtime's workers the page's isolation without a request, as the platform serves them", () => {
    expect(rules.match("/assets/kernel-worker.js").rule.headers).toMatchObject({
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
    })
  })
})
