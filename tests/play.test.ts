import { afterAll, expect, test } from "bun:test"
import { createPage, hasBrowser, setup, url } from "hamur/test"

setup({ browser: true, setupTimeout: 300_000 })

const EDITED = "Edited in the playground"
const EDIT = `export default function Home(): string { return "<h1>${EDITED}</h1>" }`

interface Frame {
  frame: { id: string; url: string }
  childFrames?: Frame[]
}

// Without site isolation the preview frame shares the page's renderer, so CDP can evaluate in it.
const view = hasBrowser("chrome")
  ? new Bun.WebView({
      width: 1440,
      height: 900,
      backend: {
        type: "chrome",
        url: false,
        argv: ["--disable-site-isolation-trials", "--disable-features=IsolateOrigins,site-per-process"],
      },
    })
  : undefined

afterAll(() => view?.close())

async function until<T>(what: string, read: () => Promise<T | undefined>, timeout = 120_000): Promise<T> {
  const end = Date.now() + timeout
  for (;;) {
    const value = await read().catch(() => undefined)
    if (value !== undefined && value !== false) return value
    if (Date.now() > end)
      throw new Error(`${what} within ${timeout / 1000} s; the output reads:\n${await outputText()}`)
    await Bun.sleep(250)
  }
}

const inPage = <T>(expression: string) => view!.evaluate<T>(expression)

const outputText = () => inPage<string>('document.querySelector("[data-output]")?.textContent ?? ""').catch(() => "")

/** Evaluates `expression` in the preview frame of port 3000, the runtime's bridge frames left out. */
async function inPreview<T>(expression: string): Promise<T | undefined> {
  const { frameTree } = await view!.cdp<{ frameTree: Frame }>("Page.getFrameTree")
  const frames: Frame[] = []
  const walk = (node: Frame) => {
    frames.push(node)
    node.childFrames?.forEach(walk)
  }
  walk(frameTree)
  const preview = frames.find(({ frame }) => /--3000-play\./.test(frame.url) && !frame.url.includes("/__vv-bridge"))
  if (!preview) return undefined
  const { executionContextId } = await view!.cdp<{ executionContextId: number }>("Page.createIsolatedWorld", {
    frameId: preview.frame.id,
    worldName: "play-test",
  })
  const { result, exceptionDetails } = await view!.cdp<{ result: { value?: T }; exceptionDetails?: unknown }>(
    "Runtime.evaluate",
    { expression, contextId: executionContextId, returnByValue: true },
  )
  return exceptionDetails ? undefined : result.value
}

test.skipIf(!view)(
  "the playground runs the base project, shows a saved edit without reloading the preview, and shares it",
  async () => {
    const base = (await Bun.file(`${import.meta.dir}/../public/base/html.json`).json()) as Record<string, string>
    const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(base["app/pages/index.ts"]!)?.[1]?.trim()
    expect(heading).toBeTruthy()

    await view!.navigate(url("/"))
    await until("the boot steps did not reach ready", () =>
      inPage<boolean>('document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'),
    )
    const port = new URL(url("/")).port
    const src = await inPage<string>('document.querySelector("iframe[data-preview]").src')
    expect(src).toMatch(new RegExp(`^http://[a-z0-9]+--3000-play\\.hamur\\.localhost:${port}/`))

    await until("the preview did not show the base project's <h1>", async () =>
      (await inPreview<string>('document.querySelector("h1")?.textContent?.trim() ?? ""')) === heading
        ? true
        : undefined,
    )
    await inPreview('document.documentElement.dataset.playMark = "kept"')

    await view!.click(".cm-content")
    await view!.press("a", { modifiers: ["Control"] })
    await view!.type(EDIT)
    await view!.press("s", { modifiers: ["Control"] })

    await until("the preview did not show the saved edit", async () =>
      (await inPreview<string>('document.querySelector("h1")?.textContent ?? ""')) === EDITED ? true : undefined,
    )
    expect(await inPreview<string>("document.documentElement.dataset.playMark")).toBe("kept")

    const output = await outputText()
    expect(output).not.toContain("Refused")
    expect(output).not.toContain("HAMUR_E")

    await view!.click("[data-share]")
    const link = await until(
      "Share gave no link",
      async () => (await inPage<string>('document.querySelector("[data-share-link]").value')) || undefined,
    )
    expect(link.startsWith(`${url("/")}#v=`)).toBe(true)
    view!.close()

    const second = await createPage(link.slice(new URL(link).origin.length), { width: 1440, height: 900, wait: "load" })
    try {
      await second.waitFor('[data-step="files"][data-state="done"]', { timeout: 120_000 })
      await second.waitFor(".cm-content", { timeout: 30_000 })
      expect(await second.text(".cm-content")).toContain(EDITED)
    } finally {
      await second.close()
    }
  },
  300_000,
)
