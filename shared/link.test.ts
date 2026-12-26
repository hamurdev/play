import { describe, expect, test } from "bun:test"
import { decodeLink, encodeLink, LinkError, type LinkInput } from "./link.ts"

const gzipBase64Url = (text: string): string =>
  btoa(String.fromCharCode(...Bun.gzipSync(new TextEncoder().encode(text))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

const linkWith = (hash: string): string => `https://play.hamur.dev/#v=0.2.0&${hash}`

async function refusal(href: string): Promise<string> {
  const error = await decodeLink(href).then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(LinkError)
  return (error as LinkError).message
}

describe("share links", () => {
  test("a link decodes to what was encoded", async () => {
    const input: LinkInput = {
      framework: "react",
      version: "0.2.0",
      files: {
        "app/pages/index.tsx": "export default () => <h1>Hi, ü</h1>\n",
        "app/pages/about.tsx": "x",
        "app/a,b.ts": "",
      },
      open: ["app/pages/index.tsx", "app/a,b.ts"],
      preview: "/about?tab=1&x=2",
    }
    const href = await encodeLink(input)
    expect(href).toStartWith("https://play.hamur.dev/?framework=react#v=0.2.0&files=")
    expect(href).toContain("&open=app/pages/index.tsx,app/a%2Cb.ts&preview=/about%3Ftab%3D1%26x%3D2")
    expect(await decodeLink(href)).toEqual(input)
  })

  test("the html framework is the link without a query", async () => {
    const href = await encodeLink({ framework: "html", version: "0.2.0", files: {} }, "http://localhost:3000")
    expect(href).toStartWith("http://localhost:3000/#v=0.2.0&files=")
    expect((await decodeLink(href)).framework).toBe("html")
  })

  test("a link on an import is made on the import's path at its commit, with no framework query", async () => {
    const at = "https://play.hamur.dev/github/productdevbook/hamur/tree/0123abc/examples/react-basic"
    const href = await encodeLink({ framework: "react", version: "0.2.0", files: { "app/a.ts": "a" } }, at)
    expect(href).toStartWith(`${at}#v=0.2.0&files=`)
    expect((await decodeLink(href)).files).toEqual({ "app/a.ts": "a" })
  })

  test("null deletes a file of the base project", async () => {
    const href = await encodeLink({ framework: "html", version: "0.2.0", files: { "server/hello.ts": null } })
    expect((await decodeLink(href)).files).toEqual({ "server/hello.ts": null })
  })

  test("a link of another version keeps its version", async () => {
    const href = await encodeLink({ framework: "html", version: "0.1.0", files: { "a.ts": "1" } })
    expect((await decodeLink(href)).version).toBe("0.1.0")
  })

  test("each refusal has its message", async () => {
    const files = (record: unknown) => linkWith(`files=${gzipBase64Url(JSON.stringify(record))}`)
    expect(await refusal(files({ "/etc/passwd": "x" }))).toBe('files: "/etc/passwd" is not a path inside the project')
    expect(await refusal(files({ "app/../x.ts": "x" }))).toBe('files: "app/../x.ts" is not a path inside the project')
    expect(await refusal(files({ "app\\x.ts": "x" }))).toBe('files: "app\\x.ts" is not a path inside the project')
    expect(await refusal(files({ "": "x" }))).toBe('files: "" is not a path inside the project')
    expect(await refusal(files({ "node_modules/a/index.js": "x" }))).toBe(
      'files: "node_modules/a/index.js" is generated and not part of a link',
    )
    expect(await refusal(files({ ".hamur/types.d.ts": "x" }))).toBe(
      'files: ".hamur/types.d.ts" is generated and not part of a link',
    )
    expect(await refusal(files({ ".output/server/index.mjs": "x" }))).toBe(
      'files: ".output/server/index.mjs" is generated and not part of a link',
    )
    expect(await refusal(files({ "apps/web/.hamur/types.d.ts": "x" }))).toBe(
      'files: "apps/web/.hamur/types.d.ts" is generated and not part of a link',
    )
    expect(await refusal(files({ "packages/base/node_modules/a/index.js": "x" }))).toBe(
      'files: "packages/base/node_modules/a/index.js" is generated and not part of a link',
    )
    expect(await refusal(files({ "apps/web/.git/config": "x" }))).toBe(
      'files: "apps/web/.git/config" is generated and not part of a link',
    )
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, at) => [`f${at}.ts`, ""]))
    expect(await refusal(files(many))).toBe("files: 501 paths, at most 500")
    const big = { "big.txt": "a".repeat(5 * 1024 * 1024 + 1) }
    expect(await refusal(files(big))).toBe("files: 5242881 bytes of text, at most 5 MiB")
    expect(await refusal(linkWith("files=a+b"))).toBe("files: not base64url")
    expect(await refusal(linkWith("files=aGVsbG8"))).toBe("files: not gzip")
    expect(await refusal(linkWith(`files=${gzipBase64Url("[1]")}`))).toBe(
      "files: not a JSON object of paths to text or null",
    )
    expect(await refusal(files({ "a.ts": 1 }))).toBe("files: not a JSON object of paths to text or null")
    expect(await refusal(linkWith(`files=${gzipBase64Url("{}")}&preview=about`))).toBe(
      'preview: "about" does not start with "/"',
    )
  })

  test("a link keeps the workspace app that ran, after its preview", async () => {
    const input: LinkInput = {
      framework: "html",
      version: "0.3.0",
      files: { "apps/web/app/pages/index.ts": "x" },
      preview: "/",
      app: "apps/web",
    }
    const href = await encodeLink(input)
    expect(href).toEndWith("&preview=/&app=apps/web")
    expect(await decodeLink(href)).toEqual(input)
  })

  test("a link of the root app of a workspace names no app", async () => {
    const input: LinkInput = { framework: "html", version: "0.3.0", files: { "app/pages/index.ts": "x" }, app: "" }
    const href = await encodeLink(input)
    expect(href).not.toContain("app=")
    expect((await decodeLink(href)).app).toBeUndefined()
  })

  test("an app that is not a path inside the project is refused", async () => {
    const link = (app: string) => linkWith(`files=${gzipBase64Url("{}")}&app=${app}`)
    expect(await refusal(link("../x"))).toBe('app: "../x" is not a path inside the project')
    expect(await refusal(link("%2Fapps%2Fweb"))).toBe('app: "/apps/web" is not a path inside the project')
    expect(await refusal(link(""))).toBe('app: "" is not a path inside the project')
    const error = await encodeLink({ framework: "html", version: "0.3.0", files: {}, app: "apps/../.." }).catch(
      (thrown: unknown) => thrown,
    )
    expect((error as LinkError).message).toBe('app: "apps/../.." is not a path inside the project')
  })

  test("encoding refuses what decoding refuses", async () => {
    const error = await encodeLink({ framework: "html", version: "0.2.0", files: { "../x": "x" } }).catch(
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(LinkError)
    expect((error as LinkError).message).toBe('files: "../x" is not a path inside the project')
  })
})
