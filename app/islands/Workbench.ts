import { defineIsland } from "@hamur/adapter-html"
import { BOOT_STEPS, STEP_LABELS } from "../../shared/boot.ts"
import { icons } from "../utils/icons.ts"
import { BUTTON, BUTTON_PRIMARY, ICON_BUTTON, INPUT, SEPARATOR } from "../utils/ui.ts"
import "../styles/play.css"

export interface WorkbenchProps {
  version: string
  frameworks: string[]
  framework: string
  notes: string[]
}

const escapeText = (text: string) =>
  text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!)

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!)

const PANEL = "flex min-h-0 min-w-0 flex-col overflow-hidden"
const PANEL_HEADER =
  "flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs font-medium tracking-wide text-muted-foreground uppercase"
const STEP =
  "flex items-center gap-1.5 whitespace-nowrap before:size-1.5 before:rounded-full before:bg-muted-foreground/30 data-[state=running]:text-foreground data-[state=running]:before:animate-pulse data-[state=running]:before:bg-amber-500 data-[state=done]:before:bg-emerald-500 data-[state=failed]:font-medium data-[state=failed]:text-destructive data-[state=failed]:before:bg-destructive data-ms:after:text-muted-foreground/70 data-ms:after:tabular-nums data-ms:after:content-[attr(data-ms)_'_ms']"

const frameworkItem = (name: string) =>
  `<hamur-select-item value="${escape(name)}" class="flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"><hamur-select-item-indicator class="flex size-4 items-center justify-center">${icons.check()}</hamur-select-item-indicator><hamur-select-item-text>${escape(name)}</hamur-select-item-text></hamur-select-item>`

export default defineIsland<WorkbenchProps>({
  render: ({ version, frameworks, framework, notes }) => `<hamur-tooltip-provider class="contents">
<div class="flex h-dvh flex-col bg-background font-sans text-sm text-foreground antialiased">
  <header class="flex h-12 shrink-0 items-center gap-3 border-b px-3">
    <div class="flex items-center gap-2">
      <span class="flex size-7 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground" aria-hidden="true">H</span>
      <strong class="font-semibold tracking-tight">Hamur</strong>
      <span class="text-muted-foreground">playground</span>
    </div>
    <span class="h-5 w-px bg-border" aria-hidden="true"></span>
    <hamur-select data-framework class="contents">
      <hamur-select-trigger><button type="button" aria-label="Framework" class="${BUTTON} h-8 min-w-28 justify-between px-2.5 font-normal"><hamur-select-value class="truncate">${escape(framework)}</hamur-select-value>${icons.chevronDown()}</button></hamur-select-trigger>
      <hamur-select-portal><hamur-select-positioner class="z-50 outline-none"><hamur-select-popup class="block max-h-80 min-w-(--anchor-width) overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"><hamur-select-list class="block">${frameworks
        .map(frameworkItem)
        .join("")}</hamur-select-list></hamur-select-popup></hamur-select-positioner></hamur-select-portal>
    </hamur-select>
    <span data-version class="ml-auto rounded-md border px-2 py-0.5 font-mono text-xs text-muted-foreground">hamur ${escape(version)}</span>
    <hamur-button><button type="button" data-reset class="${BUTTON}">${icons.reset()}Reset</button></hamur-button>
    <hamur-button disabled><button type="button" data-share disabled class="${BUTTON_PRIMARY}">${icons.link()}Share</button></hamur-button>
  </header>
  <hamur-splitter data-turns class="flex min-h-0 flex-1">
    <hamur-splitter-panel value="files" aria-label="Files" default-size="18" min-size="10" class="${PANEL} bg-sidebar text-sidebar-foreground">
      <div class="flex min-h-0 flex-1 flex-col">
        <div class="${PANEL_HEADER}">
          <span class="mr-auto">Files</span>
          <hamur-button disabled><button type="button" data-new-file disabled aria-label="New file" title="New file" class="${ICON_BUTTON} disabled:pointer-events-none disabled:opacity-50">${icons.newFile()}</button></hamur-button>
          <hamur-button disabled><button type="button" data-new-folder disabled aria-label="New folder" title="New folder" class="${ICON_BUTTON} disabled:pointer-events-none disabled:opacity-50">${icons.newFolder()}</button></hamur-button>
        </div>
        <hamur-tree data-files inert aria-label="Files" expand-on-press disallow-empty-selection class="block min-h-0 flex-1 overflow-auto p-1.5 outline-none"></hamur-tree>
      </div>
    </hamur-splitter-panel>
    <hamur-splitter-separator class="${SEPARATOR}"></hamur-splitter-separator>
    <hamur-splitter-panel value="main" default-size="82" class="${PANEL}">
      <hamur-splitter orientation="vertical" class="flex min-h-0 flex-1 flex-col">
        <hamur-splitter-panel value="work" default-size="72" class="${PANEL}">
          <hamur-splitter data-turns class="flex min-h-0 flex-1">
            <hamur-splitter-panel value="editor" aria-label="Editor" default-size="50" min-size="20" class="${PANEL}">
              <hamur-tabs data-tabs inert class="block shrink-0 border-b bg-muted/40">
                <hamur-tabs-list activate-on-focus aria-label="Open files" class="flex h-9 min-w-0 overflow-x-auto"></hamur-tabs-list>
              </hamur-tabs>
              <div data-editor role="tabpanel" class="min-h-0 flex-1 overflow-hidden"></div>
            </hamur-splitter-panel>
            <hamur-splitter-separator class="${SEPARATOR}"></hamur-splitter-separator>
            <hamur-splitter-panel value="preview" aria-label="Preview" default-size="50" min-size="20" class="${PANEL}">
              <form data-address class="flex h-9 shrink-0 items-center gap-1.5 border-b bg-muted/40 px-1.5">
                <hamur-input class="contents"><input data-preview-path value="/" aria-label="Preview path" spellcheck="false" class="${INPUT} h-7 font-mono text-xs"></hamur-input>
                <hamur-button><button type="submit" class="${BUTTON} h-7 px-2.5 text-xs">Go</button></hamur-button>
                <a data-open target="_blank" rel="noopener" hidden aria-label="Open in a new tab" title="Open in a new tab" class="${ICON_BUTTON} size-7">${icons.external()}</a>
              </form>
              <iframe data-preview title="Preview" allow="cross-origin-isolated; clipboard-write" class="min-h-0 w-full flex-1 border-0 bg-white in-data-dragging:pointer-events-none"></iframe>
            </hamur-splitter-panel>
          </hamur-splitter>
        </hamur-splitter-panel>
        <hamur-splitter-separator class="${SEPARATOR}"></hamur-splitter-separator>
        <hamur-splitter-panel value="output" aria-label="Output" default-size="28" min-size="10" class="${PANEL}">
          <div class="${PANEL_HEADER}">${icons.terminal("size-3.5")}Output</div>
          <pre data-output class="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-xs leading-5 break-all whitespace-pre-wrap"></pre>
        </hamur-splitter-panel>
      </hamur-splitter>
    </hamur-splitter-panel>
  </hamur-splitter>
  <footer aria-live="polite" class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t bg-muted/40 px-3 py-1 text-xs text-muted-foreground">
    <ol class="flex flex-wrap items-center gap-x-4 gap-y-1">${BOOT_STEPS.map((step) => `<li data-step="${step}" class="${STEP}">${STEP_LABELS[step]}</li>`).join("")}</ol>
    <p data-status-error hidden class="font-medium text-destructive"></p>
    <hamur-button><button type="button" data-retry hidden class="${BUTTON} h-6 px-2 text-xs">Retry</button></hamur-button>
    <hamur-button><button type="button" data-restart hidden class="${BUTTON} h-6 px-2 text-xs">Restart</button></hamur-button>
    <ul data-status-notes${notes.length ? "" : " hidden"} class="flex flex-wrap gap-x-3 gap-y-1">${notes.map((line) => `<li>${escapeText(line)}</li>`).join("")}</ul>
    <div data-share-result hidden class="ml-auto flex flex-wrap items-center gap-2">
      <hamur-input class="contents"><input data-share-link readonly aria-label="Share link" class="${INPUT} h-6 w-80 font-mono text-xs"></hamur-input>
      <ul data-share-notes class="flex flex-wrap gap-x-3"></ul>
    </div>
  </footer>
</div>
<hamur-toast data-toasts class="contents">
  <hamur-toast-portal>
    <hamur-toast-viewport class="fixed right-4 bottom-12 z-50 flex w-80 flex-col gap-2 outline-none">
      <template>
        <hamur-toast-toast class="block rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg transition-all duration-200 data-ending-style:translate-y-2 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0">
          <hamur-toast-content class="flex items-start gap-3">
            <div class="grid min-w-0 flex-1 gap-0.5">
              <hamur-toast-title class="block text-sm font-medium"></hamur-toast-title>
              <hamur-toast-description class="block text-xs text-muted-foreground"></hamur-toast-description>
            </div>
            <hamur-toast-close><button type="button" aria-label="Dismiss" class="${ICON_BUTTON}">${icons.close()}</button></hamur-toast-close>
          </hamur-toast-content>
        </hamur-toast-toast>
      </template>
    </hamur-toast-viewport>
  </hamur-toast-portal>
</hamur-toast>
<hamur-alert-dialog data-ask class="contents">
  <hamur-alert-dialog-portal keep-mounted>
    <hamur-alert-dialog-backdrop class="fixed inset-0 z-50 block bg-black/50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"></hamur-alert-dialog-backdrop>
    <hamur-alert-dialog-popup class="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-background p-6 shadow-lg outline-none transition duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
      <div class="grid gap-1.5">
        <hamur-alert-dialog-title class="block text-base font-semibold"></hamur-alert-dialog-title>
        <hamur-alert-dialog-description class="block text-sm text-muted-foreground"></hamur-alert-dialog-description>
      </div>
      <div class="flex justify-end gap-2">
        <hamur-alert-dialog-close><button type="button" class="${BUTTON}">Cancel</button></hamur-alert-dialog-close>
        <hamur-alert-dialog-close><button type="button" data-ask-action class="${BUTTON_PRIMARY}"></button></hamur-alert-dialog-close>
      </div>
    </hamur-alert-dialog-popup>
  </hamur-alert-dialog-portal>
</hamur-alert-dialog>
</hamur-tooltip-provider>`,
  hydrate(el, props) {
    let stop: (() => Promise<void>) | undefined
    let gone = false
    void import("../workbench/index.ts").then(({ startWorkbench }) => {
      if (!gone) stop = startWorkbench(el, props)
    })
    return () => {
      gone = true
      void stop?.()
    }
  },
})
