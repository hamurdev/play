import { afterAll, expect, test } from "bun:test"
import { setup, url } from "hamur/test"
import { findChrome, launchChrome, type Chrome } from "./chrome.ts"

setup({ browser: true, setupTimeout: 300_000 })

const RESULTS = `${import.meta.dir}/../test-results`
const executable = findChrome()

let chrome: Chrome | undefined
afterAll(() => chrome?.close())

const isPreview = (frameUrl: string) =>
  /^https?:\/\/[a-z0-9]+--3000-play\./.test(frameUrl) && !/\/__vv-bridge|\/_hamur\//.test(frameUrl)

async function until<T>(what: string, read: () => Promise<T | undefined>, timeout = 60_000): Promise<T> {
  const end = Date.now() + timeout
  for (;;) {
    const value = await read().catch(() => undefined)
    if (value) return value
    if (Date.now() > end) throw new Error(`${what} within ${timeout / 1000} s`)
    await Bun.sleep(250)
  }
}

const PANEL = 'document.querySelector("hamur-devtools").shadowRoot.querySelector("iframe").contentDocument'

test.skipIf(!executable)(
  "Hamur devtools opens in the preview, and each of its tabs shows its view",
  async () => {
    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    const inPreview = <T>(expression: string) => tab.evaluateInFrame<T>(isPreview, expression)
    try {
      await tab.navigate(url("/"))
      await until(
        "the boot steps did not reach ready",
        () => tab.evaluate<boolean>('document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'),
        240_000,
      )
      await until("the preview has no devtools button", () =>
        inPreview<boolean>(
          '(() => { const button = document.querySelector("hamur-devtools")?.shadowRoot.querySelector("[data-hamur]"); button?.click(); return Boolean(button) })()',
        ),
      )
      const names = await until("the devtools panel lists no tabs", async () => {
        const found = await inPreview<string[]>(
          `[...${PANEL}.querySelectorAll("[data-tabs] a")].map((link) => link.getAttribute("href").slice(2))`,
        )
        return found?.length ? found : undefined
      })
      expect(names).toContain("overview")
      const shown: Record<string, string> = {}
      for (const name of names) {
        await inPreview(`void (${PANEL}.defaultView.location.hash = "#/${name}")`)
        shown[name] = await until(`the devtools tab ${name} is empty`, () =>
          inPreview<string>(
            `(() => { const view = ${PANEL}.querySelector('[data-view="${name}"]'); return view?.childElementCount ? view.textContent.trim().slice(0, 200) || "(no text)" : "" })()`,
          ),
        )
      }
      console.log(JSON.stringify(shown, null, 2))
      expect(Object.entries(shown).filter(([, text]) => /^Tab ".*" failed:/.test(text))).toEqual([])
    } catch (error) {
      console.error(tab.events.slice(-60).join("\n"))
      throw error
    } finally {
      await tab
        .screenshot()
        .then((png) => Bun.write(`${RESULTS}/devtools.png`, png))
        .catch(() => {})
    }
  },
  600_000,
)
