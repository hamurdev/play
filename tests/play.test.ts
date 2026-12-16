import { afterAll, expect, test } from "bun:test"
import { createPage, setup, url } from "hamur/test"
import { findChrome, launchChrome, type Chrome, type Tab } from "./chrome.ts"

setup({ browser: true, setupTimeout: 300_000 })

const EDITED = "Edited in the playground"
const EDIT = `export default function Home(): string { return "<h1>${EDITED}</h1>" }`
const RESULTS = `${import.meta.dir}/../test-results`
const executable = findChrome()

let chrome: Chrome | undefined
afterAll(() => chrome?.close())

const isPreview = (frameUrl: string) =>
  /^https?:\/\/[a-z0-9]+--3000-play\./.test(frameUrl) && !frameUrl.includes("/__vv-bridge")

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function until<T>(what: string, read: () => Promise<T | undefined>, timeout = 120_000): Promise<T> {
  const end = Date.now() + timeout
  let last: unknown
  for (;;) {
    const value = await read().catch((error: unknown) => {
      last = error
      return undefined
    })
    if (value !== undefined && value !== false) return value
    if (Date.now() > end)
      throw new Error(
        `${what} within ${timeout / 1000} s${last === undefined ? "" : `; the last read failed: ${message(last)}`}`,
      )
    await Bun.sleep(250)
  }
}

const OUTPUT = 'document.querySelector("[data-output]")?.textContent ?? ""'
const HYDRATED = 'document.readyState === "complete" && typeof history.state?.hamurKey === "string"'
const STATUS = `[...document.querySelectorAll("[data-step]")]
  .map((step) => step.dataset.step + " " + (step.dataset.state ?? "waiting"))
  .concat(document.querySelector("[data-status-error]")?.hidden === false ? [document.querySelector("[data-status-error]").textContent] : [])
  .join(", ")`

/** Prints what the page, its frames and workers did, and keeps it with a screenshot under test-results/ for the run's artifact. */
async function report(tab: Tab, error: unknown): Promise<void> {
  const read = <T>(work: Promise<T>) => work.catch((failure: unknown) => `(unreadable: ${message(failure)})`)
  const lines = [
    `The playground test failed: ${message(error)}`,
    `Preview iframe src: ${await read(tab.evaluate<string>('document.querySelector("iframe[data-preview]")?.src ?? "(no iframe)"'))}`,
    `Status: ${await read(tab.evaluate<string>(STATUS))}`,
    "Frames and targets:",
    ...(await tab.frames().catch((failure: unknown) => [`(unreadable: ${message(failure)})`])).map(
      (frame) => `  ${frame}`,
    ),
    `Preview document: ${await read(tab.evaluateInFrame(isPreview, "document.documentElement.outerHTML.slice(0, 4000)"))}`,
    "Output:",
    String(await read(tab.evaluate<string>(OUTPUT))),
    "Console, errors and requests:",
    ...tab.events,
  ]
  const text = lines.join("\n")
  console.error(text)
  await Bun.write(`${RESULTS}/play.log`, text)
  await Bun.write(`${RESULTS}/play.png`, await tab.screenshot()).catch(() => {})
}

async function playground(tab: Tab, heading: string): Promise<string> {
  await tab.navigate(url("/"))
  await until("the boot steps did not reach ready", () =>
    tab.evaluate<boolean>('document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'),
  )
  const port = new URL(url("/")).port
  const src = await tab.evaluate<string>('document.querySelector("iframe[data-preview]").src')
  expect(src).toMatch(new RegExp(`^http://[a-z0-9]+--3000-play\\.hamur\\.localhost:${port}/`))

  const previewText = (expression: string) => tab.evaluateInFrame<string>(isPreview, expression)
  await until("the preview did not show the base project's <h1>", async () =>
    (await previewText('document.querySelector("h1")?.textContent?.trim() ?? ""')) === heading ? true : undefined,
  )
  // The server's HTML shows the <h1> before the client bundle runs; a save made then reaches no hot-update socket.
  await until("the preview did not hydrate", () => tab.evaluateInFrame<boolean>(isPreview, HYDRATED))
  await previewText('document.documentElement.dataset.playMark = "kept"')

  await tab.click(".cm-content")
  await tab.chord("a", ["Control"])
  await tab.insertText(EDIT)
  await tab.chord("s", ["Control"])

  await until("the preview did not show the saved edit", async () =>
    (await previewText('document.querySelector("h1")?.textContent ?? ""')) === EDITED ? true : undefined,
  )
  expect(await previewText("document.documentElement.dataset.playMark")).toBe("kept")

  const output = await tab.evaluate<string>(OUTPUT)
  expect(output).not.toContain("Refused")
  expect(output).not.toContain("HAMUR_E")

  await tab.click("[data-share]")
  return until(
    "Share gave no link",
    async () => (await tab.evaluate<string>('document.querySelector("[data-share-link]").value')) || undefined,
  )
}

test.skipIf(!executable)(
  "the playground runs the base project, shows a saved edit without reloading the preview, and shares it",
  async () => {
    const base = (await Bun.file(`${import.meta.dir}/../public/base/html.json`).json()) as Record<string, string>
    const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(base["app/pages/index.ts"]!)?.[1]?.trim()
    expect(heading).toBeTruthy()

    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    let link: string
    try {
      link = await playground(tab, heading!)
    } catch (error) {
      await report(tab, error).catch((failure: unknown) => console.error(`The report failed too: ${message(failure)}`))
      throw error
    }
    expect(link.startsWith(`${url("/")}#v=`)).toBe(true)
    await chrome.close()
    chrome = undefined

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
