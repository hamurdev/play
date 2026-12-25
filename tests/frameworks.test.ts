import { afterAll, expect, test } from "bun:test"
import { setup, url } from "hamur/test"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { findChrome, launchChrome, type Chrome, type Tab } from "./chrome.ts"

setup({ browser: true, setupTimeout: 300_000 })

const EDITED = "Edited in the playground"
/** A page whose `<h1>` reads `EDITED`, on one line, so the editor's input adds no indentation, for each page extension of the base projects. */
const EDITS: Record<string, string> = {
  tsx: `export default function Home() { return <h1>${EDITED}</h1> }`,
  vue: `<template><h1>${EDITED}</h1></template>`,
  svelte: `<h1>${EDITED}</h1>`,
  ts: `import { Component } from "@angular/core"; @Component({ template: "<h1>${EDITED}</h1>" }) export default class Home {}`,
}
/** `hamur dev` reloads the page when an Angular component class or a Qwik page module changes. */
const RELOADS = new Set<string>(["angular", "qwik"])
const RESULTS = `${import.meta.dir}/../test-results`
const READY = 'document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'
const OUTPUT = 'document.querySelector("[data-output]")?.textContent ?? ""'
const HYDRATED = 'document.readyState === "complete" && typeof history.state?.hamurKey === "string"'
const ACTIVE_TAB = 'document.querySelector(\'hamur-tabs-tab button[aria-selected="true"]\')?.title ?? ""'
const HEADING = 'document.querySelector("h1")?.textContent?.trim() ?? ""'
const STEPS =
  '[...document.querySelectorAll("[data-step]")].map((step) => step.dataset.step + " " + (step.dataset.state ?? "waiting") + (step.dataset.ms ? " " + step.dataset.ms + " ms" : "")).join(", ")'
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

async function report(tab: Tab, framework: string, error: unknown): Promise<void> {
  const read = <T>(work: Promise<T>) => work.catch((failure: unknown) => `(unreadable: ${message(failure)})`)
  const text = [
    `The ${framework} base project failed: ${message(error)}`,
    `Boot steps: ${await read(tab.evaluate<string>(STEPS))}`,
    `Preview document: ${await read(tab.evaluateInFrame(isPreview, "document.documentElement.outerHTML.slice(0, 4000)"))}`,
    "Output:",
    String(await read(tab.evaluate<string>(OUTPUT))),
    "Console, errors and requests:",
    ...tab.events,
  ].join("\n")
  console.error(text)
  await Bun.write(`${RESULTS}/frameworks-${framework}.log`, text)
}

for (const framework of FRAMEWORKS.filter((name) => name !== "html"))
  test.skipIf(!executable)(
    `the ${framework} base project boots, renders its page and shows a saved edit ${RELOADS.has(framework) ? "after a reload of" : "without reloading"} the preview`,
    async () => {
      const base = (await Bun.file(`${import.meta.dir}/../public/base/${framework}.json`).json()) as Record<
        string,
        string
      >
      const page = Object.keys(base).find((path) => /^app\/pages\/index\.[a-z]+$/.test(path))
      expect(page).toBeTruthy()
      const edit =
        framework === "qwik"
          ? `import { component$ } from "@qwik.dev/core"; export default component$(() => <h1>${EDITED}</h1>)`
          : EDITS[page!.slice(page!.lastIndexOf(".") + 1)]
      expect(edit).toBeTruthy()
      const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(base[page!]!)?.[1]?.trim()
      expect(heading).toBeTruthy()

      chrome = await launchChrome(executable!)
      const tab = await chrome.open(1440, 900)
      const previewText = (expression: string) => tab.evaluateInFrame<string>(isPreview, expression)
      try {
        await tab.navigate(url(`/?framework=${framework}`))
        await until("the boot steps did not reach ready", () => tab.evaluate<boolean>(READY), 240_000)
        await until("the preview did not show the base project's <h1>", async () =>
          (await previewText(HEADING)) === heading ? true : undefined,
        )
        await until("the preview did not hydrate", () => tab.evaluateInFrame<boolean>(isPreview, HYDRATED))
        await until("the editor did not open the index page", async () =>
          (await tab.evaluate<string>(ACTIVE_TAB)) === page ? true : undefined,
        )
        await previewText('document.documentElement.dataset.playMark = "kept"')

        await tab.click(".cm-content")
        await tab.chord("a", ["Control"])
        await tab.insertText(edit!)
        const saved = performance.now()
        await tab.chord("s", ["Control"])
        await until("the preview did not show the saved edit", async () =>
          (await previewText(HEADING)) === EDITED ? true : undefined,
        )
        console.log(
          `${framework}: ${await tab.evaluate<string>(STEPS)}; the edit shown ${Math.round(performance.now() - saved)} ms after the save`,
        )
        expect(await previewText("document.documentElement.dataset.playMark ?? 'reloaded'")).toBe(
          RELOADS.has(framework) ? "reloaded" : "kept",
        )

        const output = await tab.evaluate<string>(OUTPUT)
        expect(output).not.toContain("Refused")
        expect(output).not.toContain("HAMUR_E")
      } catch (error) {
        await report(tab, framework, error).catch((failure: unknown) =>
          console.error(`The report failed too: ${message(failure)}`),
        )
        throw error
      } finally {
        await tab
          .screenshot()
          .then((png) => Bun.write(`${RESULTS}/frameworks-${framework}.png`, png))
          .catch(() => {})
        await chrome.close()
        chrome = undefined
      }
    },
    600_000,
  )
