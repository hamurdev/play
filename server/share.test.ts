import { describe, expect, test } from "bun:test"
import type { PipelineContext } from "hamur/pipeline"
import pkg from "../package.json"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { decodeLink } from "../shared/link.ts"
import { shareEndpoint } from "./share.ts"

const ctx = {} as PipelineContext
const next = () => Promise.resolve(new Response("the app"))
const ENDPOINT = "https://play.hamur.dev/api/share"

const send = (init?: RequestInit, url = ENDPOINT) => shareEndpoint(new Request(url, init), ctx, next)
const post = (body: string, type = "application/json") =>
  send({ method: "POST", headers: { "content-type": type }, body })
const postJson = (body: unknown) => post(JSON.stringify(body))

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status)
  expect(response.headers.get("access-control-allow-origin")).toBe("*")
  expect(await response.json()).toEqual({ error })
}

const SHAPE = "the body is { framework?, files, open?, preview? }"

describe("POST /api/share", () => {
  test("answers a link that decodes to what was sent, on the playground's version", async () => {
    const files = { "app/pages/index.tsx": "export default () => null\n", "app/pages/about.tsx": null }
    const input = { framework: "react", files, open: ["app/pages/index.tsx"], preview: "/about" }
    const response = await post(JSON.stringify(input), "Application/JSON; charset=utf-8")
    expect(response.status).toBe(200)
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    const { url } = (await response.json()) as { url: string }
    expect(url).toStartWith("https://play.hamur.dev/?framework=react#")
    expect(await decodeLink(url)).toEqual({ ...input, version: pkg.dependencies.hamur })
  })

  test("takes html when no framework is named", async () => {
    const response = await postJson({ files: {} })
    const { url } = (await response.json()) as { url: string }
    expect((await decodeLink(url)).framework).toBe("html")
  })

  test("refuses another content type", async () => {
    await expectError(await post("{}", "text/plain"), 415, "send application/json")
    await expectError(await send({ method: "POST" }), 415, "send application/json")
  })

  test("refuses a body over 1 MiB, declared or not", async () => {
    await expectError(await postJson({ files: { "a.txt": "a".repeat(1024 * 1024) } }), 413, "the body is over 1 MiB")
    const declared = await send({
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(1024 * 1024 + 1) },
      body: "{}",
    })
    await expectError(declared, 413, "the body is over 1 MiB")
  })

  test("refuses a body that is not the shape", async () => {
    for (const body of ["", "{", "null", "[]", "{}", '{"files":[]}', '{"files":"a"}'])
      await expectError(await post(body), 400, SHAPE)
    for (const extra of [{ framework: 1 }, { open: "a" }, { open: [1] }, { preview: 1 }])
      await expectError(await postJson({ files: {}, ...extra }), 400, SHAPE)
  })

  test("refuses an unknown framework", async () => {
    await expectError(
      await postJson({ framework: "ember", files: {} }),
      400,
      `framework: "ember" is not one of ${FRAMEWORKS.join(", ")}`,
    )
  })

  test("refuses what a link cannot carry, with the link's own message", async () => {
    const cases: [object, string][] = [
      [{ files: { "../a": "" } }, 'files: "../a" is not a path inside the project'],
      [{ files: { "node_modules/a.js": "" } }, 'files: "node_modules/a.js" is generated and not part of a link'],
      [{ files: { "a.txt": 1 } }, "files: not a JSON object of paths to text or null"],
      [{ files: {}, preview: "about" }, 'preview: "about" does not start with "/"'],
      [
        { files: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`${i}.txt`, ""])) },
        "files: 501 paths, at most 500",
      ],
    ]
    for (const [body, error] of cases) await expectError(await postJson(body), 400, error)
  })
})

describe("the rest of /api/share", () => {
  test("GET answers the contract", async () => {
    const response = await send()
    expect(response.status).toBe(200)
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    const contract = (await response.json()) as { body: Record<string, string> }
    expect(contract).toMatchObject({
      method: "POST",
      url: ENDPOINT,
      version: pkg.dependencies.hamur,
      frameworks: [...FRAMEWORKS],
      limits: { paths: 500, bytes: 5242880, body: 1048576 },
    })
    expect(Object.keys(contract.body)).toEqual(["framework", "files", "open", "preview"])
  })

  test("OPTIONS answers the preflight", async () => {
    const response = await send({ method: "OPTIONS" })
    expect(response.status).toBe(204)
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, POST")
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type")
  })

  test("leaves other paths and methods to the app", async () => {
    for (const response of [await send({}, "https://play.hamur.dev/"), await send({ method: "PUT" })])
      expect(await response.text()).toBe("the app")
  })
})
