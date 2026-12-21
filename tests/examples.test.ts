import { afterAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setup, url } from "hamur/test"
import { cloneExamples, exampleFolders, pinned } from "../scripts/examples.ts"
import type { ExampleList } from "../shared/examples.ts"
import { findChrome, launchChrome, type Chrome, type Tab } from "./chrome.ts"
import { GITHUB_ORIGINS, gitHubStandIn } from "./github.ts"

setup({ browser: true, setupTimeout: 300_000 })

const RESULTS = `${import.meta.dir}/../test-results`
/** Written by a run whose every boot passed; while it is there, the boots are skipped. */
const PASSED = `${RESULTS}/examples-passed`
const READY_MS = 180_000
const READY = 'document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'
const OUTPUT = 'document.querySelector("[data-output]")?.textContent ?? ""'
const FAILED = `(() => {
  const error = document.querySelector("[data-status-error]")
  if (!error || error.hidden) return ""
  const step = document.querySelector('[data-step][data-state="failed"]')?.dataset.step ?? "a step"
  return step + ": " + error.textContent
})()`
const STEPS =
  '[...document.querySelectorAll("[data-step]")].map((step) => step.dataset.step + " " + (step.dataset.ms ?? "-") + " ms").join(", ")'
const executable = findChrome()

const version = await pinned()
const clone = await mkdtemp(join(tmpdir(), "play-examples-"))
const commit = await cloneExamples(version, clone)
const list = (await Bun.file(`${import.meta.dir}/../shared/examples.json`).json()) as ExampleList
const runnable = list.examples.filter((example) => example.why === undefined)
const cached = await Bun.file(PASSED).exists()

const files: Record<string, Uint8Array> = {}
for await (const path of new Bun.Glob("examples/**").scan({ cwd: clone, dot: true, onlyFiles: true }))
  files[path] = await Bun.file(join(clone, path)).bytes()

let chrome: Chrome | undefined
let passed = 0
afterAll(async () => {
  await chrome?.close()
  await rm(clone, { recursive: true, force: true })
})

const isPreview = (frameUrl: string) =>
  /^https?:\/\/[a-z0-9]+--3000-play\./.test(frameUrl) && !frameUrl.includes("/__vv-bridge")

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

test("the list has one entry per folder of examples/ at the release's tag", async () => {
  const folders = await exampleFolders(clone)
  expect(list.commit).toBe(commit)
  expect(list.examples.map((example) => example.name)).toEqual(folders)
  for (const example of list.examples)
    if (!(`examples/${example.name}/package.json` in files)) expect(example.why).toBeString()
  expect(runnable).not.toEqual([])
})

test("the Examples menu has one item per entry", async () => {
  const html = await (await fetch(url("/"))).text()
  const items = [...html.matchAll(/data-example="([^"]+)" data-runs="(true|false)"/g)].map(
    ([, name, runs]) => `${name} ${runs}`,
  )
  expect(items.sort()).toEqual(list.examples.map((example) => `${example.name} ${example.why === undefined}`).sort())
})

/** Waits for the ready step and a preview with text; a failed step ends the wait at once. */
async function boot(tab: Tab): Promise<void> {
  const end = Date.now() + READY_MS
  for (;;) {
    const failed = await tab.evaluate<string>(FAILED)
    if (failed) throw new Error(failed)
    if (await tab.evaluate<boolean>(READY)) {
      const text = await tab
        .evaluateInFrame<string>(isPreview, 'document.body?.innerText.trim() ?? ""')
        .catch(() => undefined)
      if (text) return
    }
    if (Date.now() > end) throw new Error(`not ready with a page within ${READY_MS / 1000} s`)
    await Bun.sleep(250)
  }
}

for (const example of runnable)
  test.skipIf(!executable || cached)(
    `examples/${example.name} runs`,
    async () => {
      const github = gitHubStandIn({
        owner: "productdevbook",
        repo: "hamur",
        commit,
        tags: [`v${version}`],
        files,
      })
      chrome = await launchChrome(executable!)
      const tab = await chrome.open(1440, 900)
      await tab.route(GITHUB_ORIGINS, (asked) => github.answer(asked))
      try {
        await tab.navigate(url(example.url))
        await boot(tab)
        console.log(`examples/${example.name}: ${await tab.evaluate<string>(STEPS)}`)
        const output = await tab.evaluate<string>(OUTPUT)
        expect(output).not.toContain("Refused")
        expect(output).not.toContain("HAMUR_E")
        passed++
      } catch (error) {
        const output = await tab.evaluate<string>(OUTPUT).catch((failure: unknown) => message(failure))
        const text = [
          `examples/${example.name} failed: ${message(error)}`,
          `Boot steps: ${await tab.evaluate<string>(STEPS).catch(message)}`,
          "Output:",
          output.slice(-3000),
        ].join("\n")
        console.error(text)
        await Bun.write(`${RESULTS}/examples-${example.name}.log`, [text, ...tab.events].join("\n"))
        throw error
      } finally {
        await tab
          .screenshot()
          .then((png) => Bun.write(`${RESULTS}/examples-${example.name}.png`, png))
          .catch(() => {})
        await chrome.close()
        chrome = undefined
      }
    },
    600_000,
  )

test.skipIf(!executable || cached)("every example that runs passed", async () => {
  expect(passed).toBe(runnable.length)
  await Bun.write(PASSED, `${commit}\n`)
})
