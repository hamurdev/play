import { afterAll, expect, test } from "bun:test"
import { createPage, setup, url } from "hamur/test"
import { LAYOUT_KEY } from "../app/workbench/layout.ts"
import type { TransformCacheReport } from "../app/workbench/session.ts"
import { GITHUB_API, importError } from "../shared/github.ts"
import { isShown } from "../shared/project.ts"
import { DESCRIPTION } from "../shared/site.ts"
import { findChrome, launchChrome, type Chrome, type ColorScheme, type Tab } from "./chrome.ts"
import { GITHUB_ORIGINS, gitHubStandIn, rateLimited, type Repository, type StandIn } from "./github.ts"

setup({ browser: true, setupTimeout: 300_000 })

const EDITED = "Edited in the playground"
const EDIT = `export default function Home(): string { return "<h1>${EDITED}</h1>" }`
const LINK_EDITED = "Edited on a share link"
const LINK_EDIT = `export default function Home(): string { return "<h1>${LINK_EDITED}</h1>" }`
const PAGE = "app/pages/index.ts"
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

/** Logs, as `[trace]` console lines, the drafts store's IndexedDB calls, the confirm dialog's open changes and presses, the boot steps and the page's hide and show. */
const TRACE = `(() => {
  const log = (...parts) => console.debug("[trace]", Math.round(performance.now()) + " ms", ...parts)
  const short = (key) => String(key).replace(/:link:([0-9a-f]{8})[0-9a-f]+$/, ":link:$1…")
  const watch = (request, what) => {
    log("idb", what)
    request.addEventListener("success", () => log("idb", what, "succeeded"))
    request.addEventListener("error", () => log("idb", what, "failed:", String(request.error)))
    request.addEventListener("blocked", () => log("idb", what, "blocked"))
    return request
  }
  const open = IDBFactory.prototype.open
  IDBFactory.prototype.open = function (name, version) {
    const request = watch(open.call(this, name, version), "open " + name + " v" + version)
    request.addEventListener("success", () =>
      request.result.addEventListener("versionchange", () => log("idb", "versionchange on " + name)),
    )
    return request
  }
  const transaction = IDBDatabase.prototype.transaction
  IDBDatabase.prototype.transaction = function (...args) {
    const created = transaction.apply(this, args)
    const what = "transaction " + created.mode
    created.addEventListener("complete", () => log("idb", what, "complete"))
    created.addEventListener("abort", () => log("idb", what, "aborted:", String(created.error)))
    return created
  }
  const close = IDBDatabase.prototype.close
  IDBDatabase.prototype.close = function () {
    log("idb", "close " + this.name)
    return close.call(this)
  }
  for (const [name, keyAt] of [["get", 0], ["delete", 0], ["put", 1]]) {
    const call = IDBObjectStore.prototype[name]
    IDBObjectStore.prototype[name] = function (...args) {
      return watch(call.apply(this, args), name + " " + short(args[keyAt]))
    }
  }
  const describe = (node) =>
    node instanceof Element
      ? node.localName + (node.hasAttribute("data-ask-action") ? "[data-ask-action]" : "") + ' "' + (node.textContent ?? "").trim().slice(0, 30) + '"'
      : String(node)
  document.addEventListener(
    "openchange",
    (event) => {
      if (!(event.target instanceof Element) || !event.target.matches("[data-ask]")) return
      const { value, details } = event.detail
      log("dialog openchange", value, details?.reason, details?.event ? details.event.type + " on " + describe(details.event.target) : "")
    },
    true,
  )
  for (const type of ["pointerdown", "click"])
    document.addEventListener(
      type,
      (event) => {
        if (event.target instanceof Element && event.target.closest("hamur-alert-dialog-popup"))
          log("dialog", type, "on", describe(event.target), "at", event.clientX, event.clientY)
      },
      true,
    )
  addEventListener("pagehide", (event) => log("pagehide", event.persisted ? "into the back/forward cache" : ""))
  addEventListener("pageshow", (event) => log("pageshow", event.persisted ? "from the back/forward cache" : ""))
  new MutationObserver((records) => {
    for (const { target } of records)
      if (target instanceof HTMLElement && target.dataset.step) log("step", target.dataset.step, target.dataset.state ?? "waiting")
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-state"] })
})()`

const OUTPUT = 'document.querySelector("[data-output]")?.textContent ?? ""'
const HYDRATED = 'document.readyState === "complete" && typeof history.state?.hamurKey === "string"'
const STATUS = `[...document.querySelectorAll("[data-step]")]
  .map((step) => step.dataset.step + " " + (step.dataset.state ?? "waiting"))
  .concat(document.querySelector("[data-status-error]")?.hidden === false ? [document.querySelector("[data-status-error]").textContent] : [])
  .join(", ")`

const DIALOG = `JSON.stringify((() => {
  const attributes = (element) =>
    element
      ? [...element.attributes].filter(({ name }) => name !== "class" && name !== "style").map(({ name, value }) => (value ? name + "=" + value : name)).join(" ")
      : "(none)"
  const action = document.querySelector("[data-ask-action]")
  return {
    open: document.querySelector("[data-ask]")?.handle?.isOpen,
    portal: attributes(document.querySelector("hamur-alert-dialog-portal")),
    popup: attributes(document.querySelector("hamur-alert-dialog-popup")),
    action: action && { text: action.textContent, visible: action.checkVisibility(), attributes: attributes(action) },
  }
})())`

const DRAFT_KEYS = `new Promise((resolve) => {
  const opening = indexedDB.open("hamur-play")
  opening.onupgradeneeded = () => opening.transaction.abort()
  opening.onerror = () => resolve("(none: " + opening.error + ")")
  opening.onsuccess = () => {
    const db = opening.result
    const keys = db.transaction("drafts").objectStore("drafts").getAllKeys()
    keys.onsuccess = () => {
      db.close()
      resolve(keys.result.join(", ") || "(none)")
    }
  }
})`

/** Prints the boot steps' times as the status bar shows them, then each runtime process's transform cache, resolution, live-binding and client build counters, a line each. */
async function printBoot(tab: Tab, label: string): Promise<TransformCacheReport | null> {
  const steps = await tab.evaluate<[string, string | null][]>(
    '[...document.querySelectorAll("[data-step]")].map((step) => [step.dataset.step, step.dataset.ms ?? null])',
  )
  console.log(`boot steps (${label}): ${steps.map(([step, ms]) => `${step} ${ms ?? "-"} ms`).join(", ")}`)
  const cache = await tab.evaluate<TransformCacheReport | null>(
    "document.querySelector('[data-step=\"deps\"]')?.transformCache?.() ?? null",
  )
  if (!cache) {
    console.log(`transform cache (${label}): no report`)
    return null
  }
  console.log(`transform cache (${label}): ${cache.entries} entries, ${cache.processes.length} processes`)
  for (const run of cache.processes)
    console.log(
      `transform cache (${label}): pid ${run.pid} ${run.argv}: ${run.hits} hits, ${run.misses} misses, ${run.writes} writes; hash ${run.hashMs} ms, read ${run.readMs} ms, write ${run.writeMs} ms, transform ${run.transformMs} ms; ${run.resolves} resolutions in ${run.resolveMs} ms; live bindings: the loader analysed ${run.linked} modules in ${run.linkMs} ms and compiled ${run.live} live in ${run.liveMs} ms, Bun.build analysed ${run.bundleLinked} in ${run.bundleLinkMs} ms and compiled ${run.bundleLive} live in ${run.bundleLiveMs} ms; client build: ${run.clientHits} read, ${run.clientMisses} built, answered in ${run.clientMs} ms`,
    )
  return cache
}

/** Prints what the page, its frames and workers did, and keeps it under test-results/ for the run's artifact. */
async function report(tab: Tab, label: string, error: unknown): Promise<void> {
  const read = <T>(work: Promise<T>) => work.catch((failure: unknown) => `(unreadable: ${message(failure)})`)
  const lines = [`The playground test failed: ${message(error)}`]
  const answers = await tab.evaluate("1").then(
    () => true,
    () => false,
  )
  if (answers)
    lines.push(
      `Preview iframe src: ${await read(tab.evaluate<string>('document.querySelector("iframe[data-preview]")?.src ?? "(no iframe)"'))}`,
      `Preview address: ${await read(tab.evaluate<string>(FIELD_PATH))}`,
      `Status: ${await read(tab.evaluate<string>(STATUS))}`,
      `Confirm dialog: ${await read(tab.evaluate<string>(DIALOG))}`,
      `Draft records: ${await read(tab.evaluate<string>(DRAFT_KEYS))}`,
      `Tree rows: ${await read(tab.evaluate<string[]>(ROWS).then((rows) => rows.join(", ")))}`,
      `Tabs: ${await read(tab.evaluate<string[]>(TABS).then((tabs) => tabs.join(", ")))}`,
      "Frames and targets:",
      ...(await tab.frames().catch((failure: unknown) => [`(unreadable: ${message(failure)})`])).map(
        (frame) => `  ${frame}`,
      ),
      `Preview document: ${await read(tab.evaluateInFrame(isPreview, "document.documentElement.outerHTML.slice(0, 4000)"))}`,
      "Output:",
      String(await read(tab.evaluate<string>(OUTPUT))),
    )
  else {
    const stack = await tab.stack()
    lines.push(
      "The page answers nothing. Its main thread was at:",
      ...(stack.length
        ? stack.map((frame) => `  ${frame}`)
        : ["  (it did not pause either, so it is not running JavaScript)"]),
    )
  }
  lines.push("Console, errors and requests:", ...tab.events)
  const text = lines.join("\n")
  console.error(text)
  await Bun.write(`${RESULTS}/play-${label}.log`, text)
}

const selectedFile = 'document.querySelector(\'hamur-tree-item[aria-selected="true"]\')?.dataset.path ?? ""'
const activeTab = 'document.querySelector(\'hamur-tabs-tab button[aria-selected="true"]\')?.title ?? ""'
const tabCount = 'document.querySelectorAll("hamur-tabs-tab").length'
const TABS =
  '[...document.querySelectorAll("[data-tab]")].map((box) => { const label = box.querySelector("[data-tab-label]"); return box.dataset.path + " " + JSON.stringify(label?.textContent) + " title " + label?.title + (label?.getAttribute("aria-selected") === "true" ? " (active)" : "") })'
const editorText = 'document.querySelector(".cm-content")?.textContent ?? ""'

/** The file tree, the tabs and the separators, after the edit is saved. */
async function parts(tab: Tab, base: Record<string, string>): Promise<void> {
  const files = Object.keys(base).filter(isShown)
  const items = await tab.evaluate<string[]>(
    '[...document.querySelectorAll("hamur-tree-item[data-path]:not([data-folder])")].map((item) => item.dataset.path)',
  )
  for (const path of files) expect(items.filter((item) => item === path)).toEqual([path])
  expect(files.filter((path) => path.split("/").length > 2).length).toBeGreaterThan(0)
  const unseen = await tab.evaluate<string[]>(
    '[...document.querySelectorAll("hamur-tree-item[data-path]")].filter((item) => !item.querySelector(":scope > hamur-tree-item-content")?.checkVisibility()).map((item) => item.dataset.path)',
  )
  expect(unseen).toEqual([])
  expect(
    await tab.evaluate<string[]>(
      '[...document.querySelectorAll("hamur-tree-item[data-folder]")].filter((item) => item.getAttribute("aria-expanded") !== "true").map((item) => item.dataset.path)',
    ),
  ).toEqual([])
  expect(
    await tab.evaluate<string[]>(
      '[...document.querySelectorAll("hamur-tree-item[data-folder]")].filter((item) => !item.querySelector(":scope > hamur-tree-item-content > hamur-tree-item-toggle")?.checkVisibility()).map((item) => item.dataset.path)',
    ),
  ).toEqual([])
  expect(await tab.evaluate<string>(selectedFile)).toBe(PAGE)

  const second = files.includes("package.json") ? "package.json" : files.find((path) => path !== PAGE)!
  const line = base[second]!.split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 3)!
  await tab.click(`hamur-tree-item[data-path="${second}"] > hamur-tree-item-content`)
  await until("a press on another file did not open its tab", async () =>
    (await tab.evaluate<number>(tabCount)) === 2 &&
    (await tab.evaluate<string>(activeTab)) === second &&
    (await tab.evaluate<string>(editorText)).includes(line)
      ? true
      : undefined,
  )
  expect(await tab.evaluate<string>(selectedFile)).toBe(second)

  await tab.evaluate("document.querySelector('hamur-tabs-tab button[aria-selected=\"true\"]').focus()")
  await tab.press("ArrowLeft")
  await until("ArrowLeft did not move to the first tab", async () =>
    (await tab.evaluate<string>(activeTab)) === PAGE && (await tab.evaluate<string>(editorText)).includes(EDITED)
      ? true
      : undefined,
  )

  await tab.click(`[aria-label="Close ${second}"]`)
  await until("closing the tab did not remove it", async () =>
    (await tab.evaluate<number>(tabCount)) === 1 ? true : undefined,
  )

  expect(await tab.evaluate<number>('document.querySelectorAll("hamur-splitter-separator").length')).toBe(3)
  const size = 'document.querySelector("hamur-splitter-separator").getAttribute("aria-valuenow")'
  await tab.evaluate('document.querySelector("hamur-splitter-separator").focus()')
  const before = await tab.evaluate<string | null>(size)
  await tab.press("ArrowRight")
  await until("ArrowRight on the first separator did not resize its panels", async () =>
    (await tab.evaluate<string | null>(size)) !== before ? true : undefined,
  )
}

const ROWS = '[...document.querySelectorAll("hamur-tree-item[data-path]")].map((item) => item.dataset.path)'
const FIELD_OPEN = 'document.activeElement?.matches("hamur-tree [data-field-input]") === true'
const FIELD_ERROR = 'document.querySelector("hamur-tree [data-field-error]")?.textContent ?? ""'

/** Opens the row's `…` menu and picks `action` in it. */
async function rowAction(tab: Tab, path: string, action: string): Promise<void> {
  await tab.click(`hamur-tree-item[data-path="${path}"] > hamur-tree-item-content [data-row-menu]`)
  const item = `hamur-menu-popup [data-row-action="${action}"]`
  await until(`the menu of ${path} did not open`, () =>
    tab.evaluate<boolean>(
      `(() => { const item = document.querySelector(${JSON.stringify(item)}); return item?.checkVisibility() === true && !item.closest("[data-starting-style]") })()`,
    ),
  )
  await tab.click(item)
}

/** Every row and tab draws its icon, and New file and Rename are a field in the tree that refuses a taken name and closes on Escape. */
async function inline(tab: Tab): Promise<void> {
  expect(
    await tab.evaluate<string[]>(
      '[...document.querySelectorAll("hamur-tree-item[data-path]")].filter((item) => !item.querySelector(":scope > hamur-tree-item-content svg")).map((item) => item.dataset.path)',
    ),
  ).toEqual([])
  expect(
    await tab.evaluate<string[]>(
      '[...document.querySelectorAll("[data-tab]")].filter((box) => !box.querySelector("svg")).map((box) => box.dataset.path)',
    ),
  ).toEqual([])

  await tab.click('hamur-tree-item[data-path="package.json"] > hamur-tree-item-content')
  await until("a press on package.json did not open its tab", async () =>
    (await tab.evaluate<string>(activeTab)) === "package.json" ? true : undefined,
  )
  await tab.click("[data-new-file]")
  await until("New file showed no field in the tree", () => tab.evaluate<boolean>(FIELD_OPEN))
  await tab.insertText("notes.md")
  await tab.press("Enter")
  await until("the new file got no row and no tab", async () =>
    (await tab.evaluate<string[]>(ROWS)).includes("notes.md") && (await tab.evaluate<string>(activeTab)) === "notes.md"
      ? true
      : undefined,
  )

  await rowAction(tab, "notes.md", "rename")
  await until("Rename showed no field in the row", () => tab.evaluate<boolean>(FIELD_OPEN))
  expect(await tab.evaluate<string>("document.activeElement.value")).toBe("notes.md")
  await tab.chord("a", ["Control"])
  await tab.insertText("renamed.md")
  await tab.press("Enter")
  await until("the inline rename did not rename the file and its tab", async () => {
    const rows = await tab.evaluate<string[]>(ROWS)
    return rows.includes("renamed.md") &&
      !rows.includes("notes.md") &&
      (await tab.evaluate<string>(activeTab)) === "renamed.md"
      ? true
      : undefined
  })
  expect(await tab.evaluate<number>(tabCount)).toBe(3)

  await rowAction(tab, "renamed.md", "rename")
  await until("Rename showed no field in the row", () => tab.evaluate<boolean>(FIELD_OPEN))
  await tab.chord("a", ["Control"])
  await tab.insertText("package.json")
  await tab.press("Enter")
  await until("a taken name did not show its refusal", async () =>
    (await tab.evaluate<string>(FIELD_ERROR)) === "package.json already exists." ? true : undefined,
  )
  expect(await tab.evaluate<boolean>(FIELD_OPEN)).toBe(true)
  await tab.press("Escape")
  await until("Escape did not close the field", async () =>
    (await tab.evaluate<boolean>('document.querySelector("hamur-tree [data-field]") === null')) ? true : undefined,
  )
  const rows = await tab.evaluate<string[]>(ROWS)
  expect(rows).toContain("renamed.md")
  expect(await tab.evaluate<boolean>('document.querySelector("hamur-tree [data-editing]") === null')).toBe(true)

  for (const path of ["renamed.md", "package.json"]) await tab.click(`[aria-label="Close ${path}"]`)
  await until("closing the two tabs did not leave the page's tab", async () =>
    (await tab.evaluate<number>(tabCount)) === 1 && (await tab.evaluate<string>(activeTab)) === PAGE ? true : undefined,
  )
}

const FILES_DONE = 'document.querySelector(\'[data-step="files"]\')?.dataset.state === "done"'
const ACTIVE_MARK =
  'document.querySelector(\'hamur-tabs-tab button[aria-selected="true"]\')?.closest("[data-tab]")?.dataset.mark ?? ""'
const UNSAVED = "// typed and not saved"

/** Leaves the page by a full load, so that the next navigation to a share link is not a change of the hash only. */
const leave = (tab: Tab) => tab.navigate(url("/deps/index.json"))

async function replaceText(tab: Tab, text: string, save: boolean): Promise<void> {
  await tab.click(".cm-content")
  await tab.chord("a", ["Control"])
  await tab.insertText(text)
  if (save) await tab.chord("s", ["Control"])
}

async function opened(tab: Tab, href: string, what: string, has: (text: string) => boolean): Promise<string> {
  await leave(tab)
  await tab.navigate(href)
  await until(`${what}: the files step did not end`, () => tab.evaluate<boolean>(FILES_DONE))
  return until(what, async () => {
    const text = await tab.evaluate<string>(editorText)
    return has(text) ? text : undefined
  })
}

/** An edit and a reload, a share link's own draft, and Reset. */
async function drafts(tab: Tab, link: string, heading: string): Promise<void> {
  await replaceText(tab, `${EDIT}\n${UNSAVED}`, false)
  await Bun.sleep(1000)
  await opened(tab, url("/"), "the unsaved edit after a reload", (text) => text.includes(UNSAVED))
  expect(await tab.evaluate<string>(activeTab)).toBe(PAGE)
  expect(await tab.evaluate<string>(ACTIVE_MARK)).toBe("unsaved")

  const onLink = await opened(tab, link, "the share link's edit", (text) => text.includes(EDITED))
  expect(onLink).not.toContain(UNSAVED)
  await replaceText(tab, LINK_EDIT, true)
  await Bun.sleep(1000)
  await opened(tab, link, "the edit on the share link after a reload", (text) => text.includes(LINK_EDITED))
  const own = await opened(tab, url("/"), "the base project's draft", (text) => text.includes(UNSAVED))
  expect(own).not.toContain(LINK_EDITED)

  await tab.click("[data-reset]")
  await until("Reset did not ask", () =>
    tab.evaluate<boolean>(
      '(() => { const action = document.querySelector("[data-ask-action]"); return action?.checkVisibility() === true && action.textContent === "Reset" && !action.closest("[data-starting-style]") })()',
    ),
  )
  await tab.click("[data-ask-action]")
  await until("Reset did not give the base project", async () => {
    if (!(await tab.evaluate<boolean>(FILES_DONE))) return undefined
    const text = await tab.evaluate<string>(editorText)
    return text.includes(heading) && !text.includes(EDITED) ? true : undefined
  })
}

const READY = 'document.querySelector(\'[data-step="ready"]\')?.dataset.state === "done"'
const INSTALLS = `(${OUTPUT}).split("$ bun install").length - 1`

/** Two saves of package.json in a row, with other dependencies than before, run one install. */
async function reinstallOnce(tab: Tab, base: Record<string, string>): Promise<void> {
  await until("the boot steps did not reach ready", () => tab.evaluate<boolean>(READY))
  const before = await tab.evaluate<number>(INSTALLS)
  const pkg = JSON.parse(base["package.json"]!) as Record<string, unknown>
  const dependencies = { ...(pkg.dependencies as Record<string, string>) }
  const [name, range] = Object.entries(dependencies)[0]!
  delete dependencies[name]
  const devDependencies = { ...(pkg.devDependencies as Record<string, string> | undefined), [name]: range }
  const changed = JSON.stringify({ ...pkg, dependencies, devDependencies }, null, 2)

  await tab.click('hamur-tree-item[data-path="package.json"] > hamur-tree-item-content')
  await until("a press on package.json did not open its tab", async () =>
    (await tab.evaluate<string>(activeTab)) === "package.json" ? true : undefined,
  )
  await replaceText(tab, changed, true)
  await tab.chord("s", ["Control"])
  await until("the save of package.json ran no install", async () =>
    (await tab.evaluate<number>(INSTALLS)) > before ? true : undefined,
  )
  await until("hamur dev did not come back after the install", () => tab.evaluate<boolean>(READY), 240_000)
  await Bun.sleep(1000)
  expect(await tab.evaluate<number>(INSTALLS)).toBe(before + 1)
  expect(await tab.evaluate<{ red: boolean; stack: boolean }>(PLANNED_EXIT)).toEqual({ red: false, stack: false })
  expect(await tab.evaluate<number>(DATA_ROWS)).toBe(0)
}

const STEP_RUNNING = 'document.querySelector("[data-step][data-state=running]") !== null'

/** What is wrong with the boot card: its title, one icon per step, a label on one line, a step's time beside its label. */
const BOOT_CARD = `(() => {
  const card = document.querySelector("[data-boot]")
  const problems = []
  if (card.querySelector("h2")?.textContent !== "Starting the playground") problems.push("no title")
  for (const step of card.querySelectorAll("[data-step]")) {
    const name = step.dataset.step
    const icons = [...step.querySelectorAll("[data-step-icon]")].filter((icon) => icon.checkVisibility())
    if (icons.length !== 1) problems.push(name + ": " + icons.length + " icons shown")
    const label = step.querySelector("[data-step-label]").getBoundingClientRect()
    if (label.height > 20) problems.push(name + ": its label wraps")
    if (step.dataset.ms === undefined) continue
    const ms = step.querySelector("[data-step-ms]")
    if (ms.textContent !== step.dataset.ms + " ms") problems.push(name + ": its time reads " + JSON.stringify(ms.textContent))
    if (ms.getBoundingClientRect().left < label.right) problems.push(name + ": its time overlaps its label")
  }
  return problems.join("; ")
})()`
const ADDRESS_HOST =
  'document.querySelector("[data-preview-host]") !== null || document.querySelector("[data-address]").innerText.includes("--3000-")'
const PLANNED_EXIT = `(() => {
  const output = document.querySelector("[data-output]")
  return {
    red: [...output.querySelectorAll("[data-ansi~=red]")].some((span) => span.textContent.includes("process.exit called")),
    stack: output.textContent.includes("assets/process-worker"),
  }
})()`
const DATA_ROWS = `document.querySelectorAll('hamur-tree-item[data-path=".data"], hamur-tree-item[data-path^=".data/"]').length`
const FIELD_PATH = 'document.querySelector("[data-preview-path]").value'
const FRAME_WIDTH = 'Math.round(document.querySelector("iframe[data-preview]").getBoundingClientRect().width)'

/** The address follows a navigation inside the app, Reload loads the frame again, and Phone narrows it to 390 px. */
async function previewBar(tab: Tab, previewText: (expression: string) => Promise<string | undefined>): Promise<void> {
  await previewText('history.pushState(null, "", "/?from=app"), "pushed"')
  await until("the address did not follow the app's own navigation", async () =>
    (await tab.evaluate<string>(FIELD_PATH)) === "/?from=app" ? true : undefined,
  )

  await tab.click("[data-reload]")
  await until("Reload did not load the frame again", async () => {
    const mark = await previewText('document.documentElement.dataset.playMark ?? ""')
    const heading = await previewText('document.querySelector("h1")?.textContent ?? ""')
    return mark === "" && heading === EDITED ? true : undefined
  })
  expect(await tab.evaluate<string>(FIELD_PATH)).toBe("/?from=app")

  await tab.click('hamur-toggle[value="phone"] button')
  await until("Phone did not make the frame 390 px wide", async () =>
    (await tab.evaluate<number>(FRAME_WIDTH)) === 390 ? true : undefined,
  )
  await tab.click('hamur-toggle[value="desktop"] button')
  await until("Desktop did not give the frame its panel's width back", async () =>
    (await tab.evaluate<number>(FRAME_WIDTH)) > 390 ? true : undefined,
  )
}

const visible = (selector: string) => `document.querySelector(${JSON.stringify(selector)})?.checkVisibility() === true`
const CODE = 'hamur-splitter-panel[value="code"]'
const PREVIEW = 'hamur-splitter-panel[value="preview"]'

/** At 800 px one panel shows at a time, and switching to Preview saves the tab with unsaved text. */
async function narrow(scheme: ColorScheme): Promise<void> {
  const tab = await chrome!.open(800, 900, scheme)
  await tab.navigate(url("/"))
  await until("the files step did not end at 800 px", () => tab.evaluate<boolean>(FILES_DONE))
  expect(await tab.evaluate<boolean>(visible(CODE))).toBe(true)
  expect(await tab.evaluate<boolean>(visible(PREVIEW))).toBe(false)
  await until("no tab opened at 800 px", async () => ((await tab.evaluate<number>(tabCount)) > 0 ? true : undefined))
  await replaceText(tab, `${EDIT}\n// typed at 800 px`, false)
  await until("the edit at 800 px did not mark its tab", async () =>
    (await tab.evaluate<string>(ACTIVE_MARK)) === "unsaved" ? true : undefined,
  )
  await tab.click(`${CODE} hamur-segment-group-item[value="preview"]`)
  await until("Preview did not take the place of Code", async () =>
    (await tab.evaluate<boolean>(visible(PREVIEW))) && !(await tab.evaluate<boolean>(visible(CODE))) ? true : undefined,
  )
  await until(
    "switching to Preview did not save the tab",
    async () => ((await tab.evaluate<string>(ACTIVE_MARK)) === "" ? true : undefined),
    240_000,
  )
  await tab
    .screenshot()
    .then((png) => Bun.write(`${RESULTS}/play-${scheme}-800.png`, png))
    .catch(() => {})
}

const CLOSED_PARTS =
  "hamur-alert-dialog-backdrop, hamur-alert-dialog-popup, hamur-popover-popup, hamur-menu-popup, hamur-select-popup, hamur-tooltip-popup, hamur-toast-toast"
const SHOWN_POPUPS = `[...document.querySelectorAll(${JSON.stringify(CLOSED_PARTS)})].filter((part) => part.checkVisibility()).map((part) => part.localName)`
const FIRST_LAYOUT = `(() => {
  const width = (value) => document.querySelector('hamur-splitter-panel[value="' + value + '"]').getBoundingClientRect().width
  return {
    styled: document.querySelector('head link[rel="stylesheet"]') !== null && getComputedStyle(document.querySelector("[data-play]")).display === "flex",
    code: width("code"),
    preview: width("preview"),
    files: Math.round(width("files")),
    separators: [...document.querySelectorAll("hamur-splitter-separator")].map((separator) => {
      const rect = separator.getBoundingClientRect()
      return Math.round(Math.min(rect.width, rect.height))
    }),
  }
})()`

/** With the page's scripts off, as before they run: no closed popup shows, the stylesheet applies, and the splitters have their first sizes. */
async function firstPaint(scheme: ColorScheme): Promise<void> {
  const tab = await chrome!.open(1440, 900, scheme)
  await tab.disableScripts()
  await tab.navigate(url("/"))
  await tab
    .screenshot()
    .then((png) => Bun.write(`${RESULTS}/play-${scheme}-first.png`, png))
    .catch(() => {})
  expect(await tab.evaluate<string[]>(SHOWN_POPUPS)).toEqual([])
  const layout = await tab.evaluate<{
    styled: boolean
    code: number
    preview: number
    files: number
    separators: number[]
  }>(FIRST_LAYOUT)
  expect(layout.styled).toBe(true)
  expect(Math.abs(layout.code / (layout.code + layout.preview) - 0.55)).toBeLessThan(0.005)
  expect(layout.files).toBe(220)
  expect(layout.separators).toEqual([1, 1, 1])
}

/**
 * Adds up the document's layout shifts from its start, as CLS counts them; `playLayoutShift()` reads the total and
 * `playLayoutShifts()` each shift, one line with its time, value and each moved node with its box before and after.
 */
const LAYOUT_SHIFT = `(() => {
  let total = 0
  const lines = []
  const box = (rect) => [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(",")
  const hooks = (element) =>
    [...element.attributes]
      .filter((attribute) => attribute.name.startsWith("data-"))
      .map((attribute) => "[" + attribute.name + (attribute.value ? "=" + attribute.value.slice(0, 24) : "") + "]")
      .join("")
  const own = (element) =>
    element.localName + hooks(element) + (element.classList.length ? "." + [...element.classList].slice(0, 4).join(".") : "")
  const describe = (node) => {
    if (!(node instanceof Element)) return node ? node.nodeName : "a removed node"
    let hooked = node.parentElement
    while (hooked && !hooks(hooked)) hooked = hooked.parentElement
    return own(node) + (hooked ? " in " + own(hooked) : "")
  }
  const add = (entries) => {
    for (const entry of entries) {
      if (!entry.hadRecentInput) total += entry.value
      const sources = entry.sources.map((source) => describe(source.node) + " " + box(source.previousRect) + " -> " + box(source.currentRect))
      lines.push(Math.round(entry.startTime) + " ms " + entry.value.toFixed(4) + (entry.hadRecentInput ? " (after input)" : "") + ": " + sources.join("; "))
    }
  }
  const observer = new PerformanceObserver((list) => add(list.getEntries()))
  observer.observe({ type: "layout-shift", buffered: true })
  globalThis.playLayoutShift = () => (add(observer.takeRecords()), total)
  globalThis.playLayoutShifts = () => (add(observer.takeRecords()), lines)
})()`

/** A saved layout other than the first, so the first paint must read it as the splitters do. */
const savedLayout = () =>
  `if (location.origin === ${JSON.stringify(new URL(url("/")).origin)} && localStorage.getItem(${JSON.stringify(LAYOUT_KEY)}) === null)
  localStorage.setItem(${JSON.stringify(LAYOUT_KEY)}, ${JSON.stringify(JSON.stringify({ page: { code: 62, preview: 38 } }))})`

async function playground(
  tab: Tab,
  base: Record<string, string>,
  heading: string,
  scheme: ColorScheme,
): Promise<string> {
  await tab.navigate(url("/"))
  await until("the boot card was not over the frame while the boot runs", () =>
    tab.evaluate<boolean>(`document.querySelector("[data-boot]")?.checkVisibility() === true && ${STEP_RUNNING}`),
  )
  await tab
    .screenshot()
    .then((png) => Bun.write(`${RESULTS}/play-${scheme}-boot.png`, png))
    .catch(() => {})
  await until("no boot step ended while the boot card was over the frame", () =>
    tab.evaluate<boolean>('document.querySelector("[data-step][data-ms]") !== null'),
  )
  expect(await tab.evaluate<string>(BOOT_CARD)).toBe("")
  await until("the boot steps did not reach ready", () => tab.evaluate<boolean>(READY))
  const shift = await tab.evaluate<number>("playLayoutShift()")
  console.log(`layout shift from the navigation to ready (${scheme}): ${shift.toFixed(4)}`)
  for (const line of await tab.evaluate<string[]>("playLayoutShifts()")) console.log(`  ${line}`)
  expect(shift).toBeLessThan(0.02)
  await until("the boot card stayed over the frame after ready", () =>
    tab.evaluate<boolean>('document.querySelector("[data-boot]")?.checkVisibility() === false'),
  )
  expect(await tab.evaluate<string>('document.querySelector("[data-preview-label]")?.textContent ?? ""')).toBe(
    "Preview ready",
  )
  expect(
    await tab.evaluate<boolean>(
      'document.querySelector("[data-app] hamur-select-trigger button")?.checkVisibility() === false',
    ),
  ).toBe(true)
  expect(await tab.evaluate<boolean>(ADDRESS_HOST)).toBe(false)
  expect(await tab.evaluate<string>(FIELD_PATH)).toBe("/")
  expect(
    Number(await tab.evaluate<string>('document.querySelector(\'[data-step="deps"]\')?.dataset.transformCache ?? "0"')),
  ).toBeGreaterThan(0)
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
  const firstVisit = await printBoot(tab, `${scheme}, first visit`)
  const clientBuilds = firstVisit?.processes.map((run) => ({ read: run.clientHits, built: run.clientMisses }))
  expect(clientBuilds?.filter(({ read, built }) => read + built > 0)).toEqual([{ read: 1, built: 0 }])
  await previewBar(tab, previewText)

  const output = await tab.evaluate<string>(OUTPUT)
  expect(output).not.toContain("Refused")
  expect(output).not.toContain("HAMUR_E")

  await parts(tab, base)
  await inline(tab)

  await tab.click("[data-share]")
  const link = await until(
    "Share gave no link",
    async () => (await tab.evaluate<string>('document.querySelector("[data-share-link]").value')) || undefined,
  )
  // Headless Chrome may refuse the clipboard, and then the toast says the link is in its field.
  await until("Share raised no toast", async () =>
    (
      await tab.evaluate<string[]>(
        '[...document.querySelectorAll("hamur-toast-title")].map((title) => title.textContent.trim())',
      )
    ).some((title) => title === "Link copied" || title === "Link ready")
      ? true
      : undefined,
  )
  return link
}

test("the server renders the asked framework, the pinned hamur and the base project's preload, and points at llms.txt", async () => {
  const pkg = (await Bun.file(`${import.meta.dir}/../package.json`).json()) as { dependencies: Record<string, string> }
  const html = await (await fetch(url("/?framework=nope"))).text()
  expect(html).toContain("Unknown framework")
  expect(html).toContain('rel="help" href="/llms.txt"')
  expect((await fetch(url("/llms.txt"))).status).toBe(200)
  expect((await fetch(url("/api/share"))).status).toBe(200)
  expect(/<span data-version[^>]*>([^<]*)<\/span>/.exec(html)?.[1]).toBe(pkg.dependencies.hamur)
  const links = html.match(/<link [^>]*>/g) ?? []
  expect(
    links.filter((link) => link.includes('rel="preload"') && link.includes('href="/base/html.json"')),
  ).toHaveLength(1)
})

const SITE = "https://play.hamur.dev"
const metaOf = (html: string, name: string) =>
  new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1]

test("the playground's page has its canonical link, share image, icons, fonts and schema.org graph", async () => {
  const response = await fetch(url("/?framework=vue"))
  const html = await response.text()
  expect(response.headers.get("x-robots-tag")).toBeNull()
  expect(html).toContain('<html lang="en"')
  expect(/<title[^>]*>([^<]*)<\/title>/.exec(html)?.[1]).toBe("Run a Hamur app in your browser · Hamur Playground")
  expect(html).toContain(`<link rel="canonical" href="${SITE}/"`)
  expect(html.match(/<h1\b/g)).toHaveLength(1)
  expect(metaOf(html, "description")).toBe(DESCRIPTION)
  expect(metaOf(html, "og:description")).toBe(DESCRIPTION)
  expect(metaOf(html, "og:url")).toBe(`${SITE}/`)
  expect(metaOf(html, "og:site_name")).toBe("Hamur Playground")
  expect(metaOf(html, "twitter:card")).toBe("summary_large_image")
  expect([metaOf(html, "og:image:width"), metaOf(html, "og:image:height")]).toEqual(["1200", "630"])

  const image = metaOf(html, "og:image")!
  expect(image).toStartWith(`${SITE}/`)
  const links = html.match(/<link [^>]*>/g) ?? []
  const hrefs = (has: string) =>
    links.filter((link) => link.includes(has)).map((link) => /href="([^"]*)"/.exec(link)![1]!)
  const icons = [...hrefs('rel="icon"'), ...hrefs('rel="apple-touch-icon"')]
  const fonts = hrefs('as="font"')
  expect(icons).toHaveLength(2)
  expect(fonts.length).toBeGreaterThanOrEqual(2)
  const [manifest] = hrefs('rel="manifest"')
  const { icons: installed } = (await (await fetch(url(manifest!))).json()) as { icons: { src: string }[] }
  for (const path of [new URL(image).pathname, ...icons, ...fonts, ...installed.map(({ src }) => src)])
    expect([path, (await fetch(url(path))).status]).toEqual([path, 200])

  const graph = /<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s.exec(html)![1]!
  const types = (JSON.parse(graph) as { "@graph": { "@type": string }[] })["@graph"].map((node) => node["@type"])
  for (const type of ["WebSite", "Organization", "WebPage", "SoftwareApplication"]) expect(types).toContain(type)
})

test("search lists the playground and none of the imports, whose links still show a share image", async () => {
  const robots = await (await fetch(url("/robots.txt"))).text()
  expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`)
  expect(robots).not.toContain("Disallow: /")
  const sitemap = await (await fetch(url("/sitemap.xml"))).text()
  expect([...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, loc]) => loc)).toEqual([`${SITE}/`])

  const response = await fetch(url("/github/productdevbook/hamur/examples/html-basic"))
  const html = await response.text()
  expect(response.headers.get("x-robots-tag")).toContain("noindex")
  expect(metaOf(html, "og:title")).toContain("productdevbook/hamur")
  expect(metaOf(html, "og:image")).toStartWith(`${SITE}/`)
})

for (const scheme of ["light", "dark"] as const)
  test.skipIf(!executable)(
    `the playground runs the base project, shows a saved edit without reloading the preview, and shares it (${scheme})`,
    async () => {
      const base = (await Bun.file(`${import.meta.dir}/../public/base/html.json`).json()) as Record<string, string>
      const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(base[PAGE]!)?.[1]?.trim()
      expect(heading).toBeTruthy()

      chrome = await launchChrome(executable!)
      await firstPaint(scheme)
      const tab = await chrome.open(1440, 900, scheme)
      await tab.addScript(TRACE)
      await tab.addScript(LAYOUT_SHIFT)
      await tab.addScript(savedLayout())
      let link: string
      try {
        link = await playground(tab, base, heading!, scheme)
        await drafts(tab, link, heading!)
        await reinstallOnce(tab, base)
        await narrow(scheme)
      } catch (error) {
        await report(tab, scheme, error).catch((failure: unknown) =>
          console.error(`The report failed too: ${message(failure)}`),
        )
        throw error
      } finally {
        await printBoot(tab, `${scheme}, last visit`).catch((failure: unknown) =>
          console.error(`The boot steps could not be read: ${message(failure)}`),
        )
        await until("the preview was not ready for the screenshot", () => tab.evaluate<boolean>(READY), 60_000).catch(
          (failure: unknown) => console.error(message(failure)),
        )
        await tab
          .screenshot()
          .then((png) => Bun.write(`${RESULTS}/play-${scheme}.png`, png))
          .catch(() => {})
      }
      expect(link.startsWith(`${url("/")}#v=`)).toBe(true)
      await chrome.close()
      chrome = undefined

      const second = await createPage(link.slice(new URL(link).origin.length), {
        width: 1440,
        height: 900,
        wait: "load",
      })
      try {
        await second.waitFor('[data-step="files"][data-state="done"]', { timeout: 120_000 })
        await second.waitFor(".cm-content", { timeout: 30_000 })
        const shown = await until(
          "the shared edit in the second page's editor",
          async () => {
            const text = await second.text(".cm-content")
            return text.includes(EDITED) ? text : undefined
          },
          30_000,
        )
        expect(shown).toContain(EDITED)
      } finally {
        await second.close()
      }
    },
    600_000,
  )

const HTML_BASIC = "examples/html-basic"

/** Opens `path` with GitHub's two hosts answered by `github`, and waits for the line the boot stopped with. */
async function refusal(path: string, github: StandIn): Promise<string> {
  const tab = await chrome!.open(1440, 900)
  await tab.route(GITHUB_ORIGINS, (asked) => github.answer(asked))
  await tab.navigate(url(path))
  return until(
    "the import was not refused",
    async () =>
      (await tab.evaluate<string>('document.querySelector("[data-status-error]")?.textContent ?? ""')) || undefined,
  )
}

test.skipIf(!executable)(
  "an import of examples/html-basic of productdevbook/hamur runs from GitHub's two hosts, and a refused one says why",
  async () => {
    const fixture = (await Bun.file(`${import.meta.dir}/fixtures/html-basic.json`).json()) as {
      commit: string
      files: Record<string, string>
    }
    const repository: Repository = { owner: "productdevbook", repo: "hamur", ...fixture }
    const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(fixture.files[`${HTML_BASIC}/${PAGE}`]!)?.[1]?.trim()
    expect(heading).toBeTruthy()
    const github = gitHubStandIn(repository)

    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    await tab.route(GITHUB_ORIGINS, (asked) => github.answer(asked))
    try {
      await tab.navigate(url(`/github/productdevbook/hamur/${HTML_BASIC}`))
      await until("the import did not replace the URL by its commit's", async () =>
        (await tab.evaluate<string>("location.pathname")) ===
        `/github/productdevbook/hamur/tree/${fixture.commit}/${HTML_BASIC}`
          ? true
          : undefined,
      )
      expect(github.asked.filter((asked) => asked.startsWith(GITHUB_API))).toEqual([
        `${GITHUB_API}/repos/productdevbook/hamur/commits/HEAD`,
        `${GITHUB_API}/repos/productdevbook/hamur/git/trees/tree-of-${fixture.commit}?recursive=1`,
      ])
      await until("the import did not reach ready", () => tab.evaluate<boolean>(READY), 480_000)
      await until("the preview did not show the example's <h1>", async () =>
        (await tab.evaluateInFrame<string>(isPreview, 'document.querySelector("h1")?.textContent?.trim() ?? ""')) ===
        heading
          ? true
          : undefined,
      )
      const output = await tab.evaluate<string>(OUTPUT)
      expect(output).not.toContain("Refused")
      expect(output).not.toContain("HAMUR_E")
      expect(tab.events.filter((line) => /github(usercontent)?\.com/.test(line) && / failed /.test(line))).toEqual([])

      await tab.click("[data-share]")
      const link = await until(
        "Share gave no link on the import",
        async () => (await tab.evaluate<string>('document.querySelector("[data-share-link]").value')) || undefined,
      )
      expect(link.startsWith(`${url(`/github/productdevbook/hamur/tree/${fixture.commit}/${HTML_BASIC}`)}#v=`)).toBe(
        true,
      )
    } catch (error) {
      await report(tab, "import", error).catch((failure: unknown) =>
        console.error(`The report failed too: ${message(failure)}`),
      )
      throw error
    } finally {
      await tab
        .screenshot()
        .then((png) => Bun.write(`${RESULTS}/play-import.png`, png))
        .catch(() => {})
    }
    await tab.navigate("about:blank")

    expect(
      await refusal(`/github/productdevbook/hamur/tree/${fixture.commit}/examples`, gitHubStandIn(repository)),
    ).toBe('examples is not a Hamur app: it has no hamur.config.ts and no "hamur" in package.json')
    const reset = new Date(Date.now() + 40 * 60_000)
    expect(
      await refusal(
        `/github/productdevbook/hamur/${HTML_BASIC}`,
        gitHubStandIn(repository, () => rateLimited(reset)),
      ),
    ).toBe(importError.rateLimited(reset))
    await chrome.close()
    chrome = undefined
  },
  600_000,
)

const MONOREPO_DIR = "examples/monorepo"
const KINDS =
  '[...document.querySelectorAll("hamur-tree-item[data-folder][data-kind]")].map((item) => item.dataset.path + " " + item.dataset.kind + (item.hasAttribute("data-running") ? " running" : "")).sort()'

/** Loads `path` through the preview's address and waits for the preview to show `has`. */
async function previewText(tab: Tab, path: string, has: string): Promise<string> {
  await tab.click("[data-preview-path]")
  await tab.chord("a", ["Control"])
  await tab.insertText(path)
  await tab.press("Enter")
  return until(`the preview did not show "${has}" at ${path}`, async () => {
    const text = await tab.evaluateInFrame<string>(isPreview, 'document.body?.innerText ?? ""')
    return text?.includes(has) ? text : undefined
  })
}

const lines = (text: string) => text.split("\n").map((line) => line.trim())

test.skipIf(!executable)(
  "an import of examples/monorepo runs hamur dev in apps/admin, and the app picker runs apps/web",
  async () => {
    const fixture = (await Bun.file(`${import.meta.dir}/fixtures/monorepo.json`).json()) as {
      commit: string
      files: Record<string, string>
    }
    const tag = `v${JSON.parse(fixture.files[`${MONOREPO_DIR}/package.json`]!).dependencies.hamur}`
    const github = gitHubStandIn({ owner: "productdevbook", repo: "hamur", tags: [tag], ...fixture })
    const heading = (app: string) =>
      /<h1[^>]*>([^<]*)<\/h1>/.exec(fixture.files[`${MONOREPO_DIR}/${app}/${PAGE}`]!)?.[1]?.trim()
    const h1 = 'document.querySelector("h1")?.textContent?.trim() ?? ""'
    const layout = 'document.querySelector("header")?.parentElement?.className ?? ""'

    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    await tab.route(GITHUB_ORIGINS, (asked) => github.answer(asked))
    try {
      await tab.navigate(url(`/github/productdevbook/hamur/tree/${tag}/${MONOREPO_DIR}`))
      await until("the import did not reach ready", () => tab.evaluate<boolean>(READY), 480_000)
      expect(await tab.evaluate<string>(OUTPUT)).toContain("$ cd apps/admin && hamur dev --port 3000")
      await until("the preview did not show apps/admin's <h1>", async () =>
        (await tab.evaluateInFrame<string>(isPreview, h1)) === heading("apps/admin") ? true : undefined,
      )
      expect(await tab.evaluate<string[]>(KINDS)).toEqual([
        "apps/admin app running",
        "apps/web app",
        "packages/base layer",
      ])
      expect(await tab.evaluate<boolean>('document.querySelector("[data-app]")?.hidden === false')).toBe(true)
      expect(await tab.evaluateInFrame<string>(isPreview, layout)).toBe("theme-layout")
      expect(lines(await previewText(tab, "/robots.txt", "Disallow:"))).toContain("Disallow: /")

      await tab.click("[data-app] hamur-select-trigger button")
      const item = '[data-app-item="apps/web"]'
      await until("the app picker did not open", () =>
        tab.evaluate<boolean>(`document.querySelector(${JSON.stringify(item)})?.checkVisibility() === true`),
      )
      await tab.click(item)
      await until("the picker did not start hamur dev in apps/web", async () =>
        (await tab.evaluate<string>(OUTPUT)).includes("$ cd apps/web && hamur dev --port 3000") ? true : undefined,
      )
      await until("apps/web did not reach ready", () => tab.evaluate<boolean>(READY), 180_000)
      await until("the preview did not show apps/web's <h1>", async () =>
        (await tab.evaluateInFrame<string>(isPreview, h1)) === heading("apps/web") ? true : undefined,
      )
      expect(await tab.evaluate<string[]>(KINDS)).toEqual([
        "apps/admin app",
        "apps/web app running",
        "packages/base layer",
      ])
      expect(await tab.evaluateInFrame<string>(isPreview, layout)).toBe("base-layout")
      expect(
        await tab.evaluateInFrame<string>(isPreview, 'document.querySelector(".acme-card p")?.textContent ?? ""'),
      ).toBe("This card comes from the base layer.")
      await previewText(tab, "/about", "A page of the web app only.")
      const output = await tab.evaluate<string>(OUTPUT)
      expect(output).not.toContain("Refused")
      expect(output).not.toContain("HAMUR_E")
    } catch (error) {
      await report(tab, "monorepo", error).catch((failure: unknown) =>
        console.error(`The report failed too: ${message(failure)}`),
      )
      throw error
    } finally {
      await tab
        .screenshot()
        .then((png) => Bun.write(`${RESULTS}/play-monorepo.png`, png))
        .catch(() => {})
      await chrome?.close()
      chrome = undefined
    }
  },
  900_000,
)

/** Keeps the URL of each worker the page starts under the name `types`. */
const TYPES_WORKER = `(() => {
  globalThis.playTypes = []
  globalThis.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options)
      if (options?.name === "types") playTypes.push(new URL(url, location.href).href)
    }
  }
})()`

const TYPED = `import { read, useData } from "@hamur/adapter-html"
import type { AppPath } from "hamur/app"
import { getPost } from "#server"
export const team: AppPath = "/team"
export const reads = { post: read(getPost, { slug: "a" }) }
export default function Home(): string {
const { post } = useData(reads)
return post`

const MARKED = '[...document.querySelectorAll(".cm-lintRange-error")].map((mark) => mark.textContent)'
const TOOLTIP = 'document.querySelector(".cm-tooltip-hover")?.textContent ?? ""'

test.skipIf(!executable)(
  "the editor knows the types of the project and of hamur typegen, and ?types=0 downloads none of it",
  async () => {
    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    await tab.addScript(TYPES_WORKER)
    const marked = (what: string, expected: string[]) =>
      until(what, async () =>
        JSON.stringify(await tab.evaluate<string[]>(MARKED)) === JSON.stringify(expected) ? true : undefined,
      )
    const type = async (text: string) => {
      await tab.click(".cm-content")
      await tab.chord("a", ["Control"])
      await tab.insertText(text)
    }
    try {
      await tab.navigate(url("/"))
      await until("the boot did not reach ready", () => tab.evaluate<boolean>(READY), 480_000)
      const ready = performance.now()
      await type(`${TYPED}.titel }`)
      await marked("the wrong field and the unknown path were not underlined", ["team", "titel"])
      console.log(`types: the first problems ${Math.round(performance.now() - ready)} ms after ready`)
      const [worker, ...others] = await tab.evaluate<string[]>("playTypes")
      expect(worker).toBeTruthy()
      expect(others).toEqual([])
      await tab.hover(".cm-line:last-child .cm-lintRange-error")
      await until("the problem did not show TypeScript's text", async () =>
        (await tab.evaluate<string>(TOOLTIP)).includes(
          "Property 'titel' does not exist on type '{ title: string; loadedAt: string; }'. Did you mean 'title'?",
        )
          ? true
          : undefined,
      )

      await type(TYPED)
      const typed = performance.now()
      await tab.insertText(".")
      await until("no completion offered the fields of the handler's answer", async () =>
        (await tab.evaluate<string>('document.querySelector(".cm-tooltip-autocomplete ul")?.innerText ?? ""'))
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .join() === "loadedAt,title"
          ? true
          : undefined,
      )
      console.log(`types: the completions ${Math.round(performance.now() - typed)} ms after the key`)
      await tab
        .screenshot()
        .then((png) => Bun.write(`${RESULTS}/play-types.png`, png))
        .catch(() => {})
      await tab.press("Escape")

      await type(`${TYPED}.title }`)
      await marked("the right field kept its underline", ["team"])
      await tab.hover(".cm-line:nth-child(5) .tok-function")
      await until("the pointer over a name showed no type", async () =>
        (await tab.evaluate<string>(TOOLTIP)).includes("read<") ? true : undefined,
      )

      await tab.click("[data-command-line]")
      await tab.insertText("bunx hamur add page team")
      await tab.press("Enter")
      await marked("the path of a new page stayed unknown", [])

      await tab.navigate(url("/?types=0"))
      await until("the boot with ?types=0 did not reach ready", () => tab.evaluate<boolean>(READY), 480_000)
      await type(`${TYPED}.titel }`)
      await Bun.sleep(3000)
      expect(await tab.evaluate<string[]>("playTypes")).toEqual([])
      expect(await tab.evaluate<string[]>(MARKED)).toEqual([])
      expect(
        await tab.evaluate<string[]>('performance.getEntriesByType("resource").map((entry) => entry.name)'),
      ).not.toContain(worker!)
    } catch (error) {
      await report(tab, "types", error).catch((failure: unknown) =>
        console.error(`The report failed too: ${message(failure)}`),
      )
      throw error
    } finally {
      await chrome?.close()
      chrome = undefined
    }
  },
  600_000,
)

test.skipIf(!executable)(
  "a command typed under Output runs in the project, and the page it adds renders in the preview",
  async () => {
    chrome = await launchChrome(executable!)
    const tab = await chrome.open(1440, 900)
    try {
      await tab.navigate(url("/"))
      await until("the boot did not reach ready", () => tab.evaluate<boolean>(READY), 480_000)
      await tab.click("[data-command-line]")
      await tab.insertText("bunx hamur add page team")
      await tab.press("Enter")
      await until("the command added no row for its page", async () =>
        (await tab.evaluate<string[]>(ROWS)).includes("app/pages/team.ts") ? true : undefined,
      )
      expect(await tab.evaluate<string>(OUTPUT)).toContain("$ bunx hamur add page team")
      await previewText(tab, "/team", "")
      await until("the preview did not render /team", async () => {
        const h1 = await tab.evaluateInFrame<string>(isPreview, 'document.querySelector("h1")?.textContent ?? ""')
        if (h1 === "Team") return true
        await tab.click("[data-reload]")
        await Bun.sleep(3000)
        return undefined
      })
      expect(await tab.evaluate<string>(FIELD_PATH)).toBe("/team")
    } catch (error) {
      await report(tab, "command", error).catch((failure: unknown) =>
        console.error(`The report failed too: ${message(failure)}`),
      )
      throw error
    } finally {
      await tab
        .screenshot()
        .then((png) => Bun.write(`${RESULTS}/play-command.png`, png))
        .catch(() => {})
      await chrome?.close()
      chrome = undefined
    }
  },
  600_000,
)
