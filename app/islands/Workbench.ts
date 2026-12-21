import { defineIsland } from "@hamur/adapter-html"
import { Icon } from "@hamur/icon/html"
import { BOOT_STEPS, STEP_LABELS } from "../../shared/boot.ts"
import type { Example } from "../../shared/examples.ts"
import type { GitHubSource } from "../../shared/github.ts"
import { escapeHtml } from "../../shared/html.ts"
import { FILE_KINDS, type FileKind } from "../../shared/tree.ts"
import { BADGES, type Badge } from "../workbench/status.ts"
import { BAR_ICON_BUTTON, button, ICON_BUTTON, iconButton, input, partHeader, SEPARATOR } from "../ui.ts"
import "../styles/play.css"

export interface WorkbenchProps {
  version: string
  frameworks: string[]
  framework: string
  examples: Example[]
  notes: string[]
  github?: GitHubSource
}

const icon = (name: string, size = "size-4") => Icon({ name: `lucide:${name}`, class: `${size} shrink-0` })

const KIND_ICONS: Record<FileKind, string> = { code: "file-code", json: "braces", text: "file-text", file: "file" }

const MARK = `<svg viewBox="0 0 32 32" aria-hidden="true" class="size-6 shrink-0"><rect width="32" height="32" rx="7" class="fill-primary"/><path d="M5 23C5 14 9.5 8 16 8C22.5 8 27 14 27 23C23.6 24.2 20 24.6 16 24.6C12 24.6 8.4 24.2 5 23Z" class="fill-primary-foreground"/></svg>`

const PANEL = "flex min-h-0 min-w-0 flex-col overflow-hidden"
const BAR = "flex h-12 shrink-0 items-center gap-2 border-b px-3"
const ROW =
  "group/row flex h-7 cursor-pointer items-center gap-1.5 rounded-md pr-0.5 pl-1.5 outline-none select-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [:focus-visible>&]:ring-2 [:focus-visible>&]:ring-ring/50 [[aria-selected=true]>&]:bg-accent [[aria-selected=true]>&]:font-medium [[aria-selected=true]>&]:text-accent-foreground [[data-editing]>&]:hidden"
const OPEN = "[[aria-expanded=true]>hamur-tree-item-content_&]"
const KINDED = "[[data-kind]>hamur-tree-item-content_&]:hidden!"
const MENU_POPUP =
  "block min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none transition-[opacity,scale] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0"
const MENU_ITEM =
  "flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-[13px] outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground"
const SEGMENT =
  "inline-flex h-7 cursor-pointer items-center rounded-md px-2.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs"
const TOGGLE = `${BAR_ICON_BUTTON} data-pressed:bg-accent data-pressed:text-foreground`

const rowMenu = () =>
  `<hamur-menu-trigger for="play-row-menu"><button type="button" data-row-menu aria-label="Actions" title="Actions" class="${ICON_BUTTON} opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100">${icon("ellipsis", "size-3.5")}</button></hamur-menu-trigger>`

const rowName = `<hamur-tree-item-text data-name class="min-w-0 flex-1 truncate"></hamur-tree-item-text>`

const treeFile = (kind: FileKind) =>
  `<template data-template="tree-file" data-kind="${kind}"><hamur-tree-item class="block"><hamur-tree-item-content class="${ROW}"><span class="size-3.5 shrink-0"></span><span class="flex text-muted-foreground">${icon(KIND_ICONS[kind], "size-3.5")}</span>${rowName}${rowMenu()}</hamur-tree-item-content></hamur-tree-item></template>`

const treeFolder = () =>
  `<template data-template="tree-folder"><hamur-tree-item data-folder class="block"><hamur-tree-item-content class="${ROW}"><hamur-tree-item-toggle class="flex size-3.5 items-center justify-center text-muted-foreground transition-transform duration-150 data-expanded:rotate-90">${icon("chevron-right", "size-3.5")}</hamur-tree-item-toggle><span class="flex text-muted-foreground ${OPEN}:hidden ${KINDED}">${icon("folder", "size-3.5")}</span><span class="hidden text-muted-foreground ${OPEN}:flex ${KINDED}">${icon("folder-open", "size-3.5")}</span><span class="hidden text-muted-foreground [[data-kind=app]>hamur-tree-item-content_&]:flex">${icon("app-window", "size-3.5")}</span><span class="hidden text-muted-foreground [[data-kind=layer]>hamur-tree-item-content_&]:flex">${icon("layers", "size-3.5")}</span>${rowName}<span class="hidden size-1.5 shrink-0 rounded-full bg-emerald-500 [[data-running]>hamur-tree-item-content_&]:block"></span>${rowMenu()}</hamur-tree-item-content><hamur-tree-group class="ms-[13px] block border-s border-border/70 ps-1"></hamur-tree-group></hamur-tree-item></template>`

const TREE_FIELD = `<template data-template="tree-field"><div data-field class="py-0.5 pr-0.5 pl-1.5"><hamur-input class="contents"><input data-field-input spellcheck="false" autocomplete="off" class="h-7 w-full min-w-0 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"></hamur-input><p data-field-error role="alert" class="px-0.5 pt-1 text-xs text-destructive empty:hidden"></p></div></template>`

const tab = (kind: FileKind) =>
  `<template data-template="tab" data-kind="${kind}"><div data-tab class="group/tab relative flex h-full max-w-56 shrink-0 items-center gap-1 border-r pr-1 pl-3 text-muted-foreground transition-colors hover:text-foreground has-aria-selected:bg-background has-aria-selected:text-foreground has-aria-selected:shadow-[inset_0_2px_0_var(--primary)]"><span class="flex">${icon(KIND_ICONS[kind], "size-3.5")}</span><hamur-tabs-tab class="contents"><button type="button" data-tab-label class="h-full min-w-0 cursor-pointer truncate text-[13px] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"></button></hamur-tabs-tab><button type="button" data-tab-close class="${ICON_BUTTON} relative z-10 size-5">${icon("x", "size-3.5")}</button></div></template>`

const appItem = () =>
  `<template data-template="app-item"><hamur-select-item class="${MENU_ITEM}"><hamur-select-item-indicator class="flex size-4 items-center justify-center">${icon("check")}</hamur-select-item-indicator><hamur-select-item-text data-app-path class="font-mono text-xs"></hamur-select-item-text><span data-app-name class="ml-auto truncate pl-3 text-xs text-muted-foreground"></span></hamur-select-item></template>`

const frameworkItem = (name: string) =>
  `<hamur-select-item value="${escapeHtml(name)}" class="${MENU_ITEM}"><hamur-select-item-indicator class="flex size-4 items-center justify-center">${icon("check")}</hamur-select-item-indicator><hamur-select-item-text>${escapeHtml(name)}</hamur-select-item-text></hamur-select-item>`

const GROUP_LABEL = "block px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"

const exampleItem = ({ name, framework, description, url, source, why }: Example) => {
  const runs = why === undefined
  const line = why ?? description
  // `external` loads the page anew: a client navigation would boot a second runtime in this document.
  const link = runs
    ? `href="${escapeHtml(url)}" rel="external"`
    : `href="${escapeHtml(source)}" target="_blank" rel="external noreferrer"`
  return `<hamur-menu-link-item close-on-click class="contents"><a ${link} data-example="${escapeHtml(name)}" data-runs="${runs}" class="grid cursor-default grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-sm px-2 py-1.5 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"><span class="truncate font-mono text-xs">${escapeHtml(name)}</span><span class="flex items-center gap-1.5 text-xs text-muted-foreground">${escapeHtml(framework)}${runs ? "" : icon("arrow-up-right", "size-3.5")}</span><span title="${escapeHtml(line)}" class="col-span-2 truncate text-xs text-muted-foreground empty:hidden">${escapeHtml(line)}</span></a></hamur-menu-link-item>`
}

const exampleGroup = (label: string, examples: Example[]) =>
  examples.length
    ? `<hamur-menu-group class="block"><hamur-menu-group-label class="${GROUP_LABEL}">${label}</hamur-menu-group-label>${examples.map(exampleItem).join("")}</hamur-menu-group>`
    : ""

const examplesMenu = (examples: Example[]) => {
  const items = examples.length
    ? exampleGroup(
        "Run here",
        examples.filter((example) => example.why === undefined),
      ) +
      exampleGroup(
        "On GitHub only",
        examples.filter((example) => example.why !== undefined),
      )
    : `<hamur-menu-item disabled class="${MENU_ITEM} text-muted-foreground">No examples in this build</hamur-menu-item>`
  return `<hamur-menu data-examples class="contents">
          <hamur-menu-trigger>${button(`${icon("book-open")}<span class="max-sm:sr-only">Examples</span>`, {
            bare: true,
            variant: "ghost",
            small: true,
          })}</hamur-menu-trigger>
          <hamur-menu-portal keep-mounted container="[data-layer]">
            <hamur-menu-positioner data-examples-positioner class="z-50 outline-none">
              <hamur-menu-popup class="${MENU_POPUP} max-h-[min(70dvh,32rem)] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto">${items}</hamur-menu-popup>
            </hamur-menu-positioner>
          </hamur-menu-portal>
        </hamur-menu>`
}

const BADGE_PARTS: Record<Badge, [icon: string, iconClass: string, shown: string]> = {
  starting: ["loader-circle", "size-3.5 animate-spin", "group-data-[status=starting]/status:inline-flex"],
  installing: ["loader-circle", "size-3.5 animate-spin", "group-data-[status=installing]/status:inline-flex"],
  ready: ["circle-check", "size-3.5 text-emerald-500", "group-data-[status=ready]/status:inline-flex"],
  stopped: ["circle-x", "size-3.5 text-destructive", "group-data-[status=stopped]/status:inline-flex"],
}

const badge = (name: Badge) => {
  const [iconName, iconClass, shown] = BADGE_PARTS[name]
  return `<span class="hidden items-center gap-1.5 ${shown}">${icon(iconName, iconClass)}${BADGES[name]}</span>`
}

const viewSwitch = () =>
  `<hamur-segment-group data-view-switch value="code" aria-label="Panel" class="flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5 lg:hidden"><hamur-segment-group-item value="code" data-checked class="${SEGMENT}">Code</hamur-segment-group-item><hamur-segment-group-item value="preview" class="${SEGMENT}">Preview</hamur-segment-group-item></hamur-segment-group>`

// Tailwind finds class names in the source text, so each state's variant is written out in full.
const STEP_ICONS: [icon: string, className: string][] = [
  ["circle", "group-data-[state=waiting]/step:flex text-muted-foreground/50"],
  ["loader-circle", "group-data-[state=running]/step:flex animate-spin text-foreground"],
  ["circle-check", "group-data-[state=done]/step:flex text-emerald-500"],
  ["circle-x", "group-data-[state=failed]/step:flex text-destructive"],
]

const step = (name: (typeof BOOT_STEPS)[number]) =>
  `<li data-step="${name}" data-state="waiting" class="group/step grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-2.5 py-1.5">${STEP_ICONS.map(([iconName, className]) => `<span data-step-icon class="hidden h-4 items-center ${className}">${icon(iconName)}</span>`).join("")}<div class="grid min-w-0 gap-0.5"><span data-step-label class="truncate text-[13px] leading-4 whitespace-nowrap text-muted-foreground group-data-[state=done]/step:text-foreground group-data-[state=failed]/step:font-medium group-data-[state=failed]/step:text-destructive group-data-[state=running]/step:font-medium group-data-[state=running]/step:text-foreground">${STEP_LABELS[name]}</span><p data-step-detail class="truncate font-mono text-xs text-muted-foreground empty:hidden"></p></div><span data-step-ms class="text-right text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums"></span></li>`

export default defineIsland<WorkbenchProps>({
  render: ({
    version,
    frameworks,
    framework,
    examples,
  }) => `<div data-play data-view="code" class="flex h-dvh flex-col bg-background font-sans text-[13px] text-foreground antialiased">
  <hamur-splitter data-layout="page" class="flex min-h-0 flex-1">
    <hamur-splitter-panel value="code" aria-label="Code" default-size="55" min-size="30" class="${PANEL} flex-[var(--size-page-code,55_1_0px)] max-lg:in-data-[view=preview]:hidden">
      <div class="${BAR}">
        ${MARK}<h1 class="shrink-0 text-[13px] font-semibold whitespace-nowrap max-sm:sr-only">Hamur Playground</h1>
        <hamur-select data-framework class="contents">
          <hamur-select-trigger>${button(
            `<hamur-select-value class="truncate">${escapeHtml(framework)}</hamur-select-value><span class="text-muted-foreground" aria-hidden="true">·</span><span data-version class="font-mono text-xs font-normal text-muted-foreground">${escapeHtml(version)}</span>${icon("chevron-down", "size-4 text-muted-foreground")}`,
            {
              attrs: 'aria-label="Framework"',
              bare: true,
              variant: "ghost",
              small: true,
              className: "-ml-1 min-w-0 gap-1.5 text-foreground",
            },
          )}</hamur-select-trigger>
          <hamur-select-portal><hamur-select-positioner class="z-50 outline-none"><hamur-select-popup class="block max-h-80 min-w-(--anchor-width) overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"><hamur-select-list class="block">${frameworks
            .map(frameworkItem)
            .join("")}</hamur-select-list></hamur-select-popup></hamur-select-positioner></hamur-select-portal>
        </hamur-select>
        ${examplesMenu(examples)}
        <span data-status="starting" role="status" class="group/status inline-flex h-6 shrink-0 items-center rounded-md border px-2 text-xs text-muted-foreground max-sm:hidden">${(Object.keys(BADGES) as Badge[]).map(badge).join("")}</span>
        <span class="flex-1"></span>
        ${viewSwitch()}
        <hamur-popover data-share-popover class="contents">
          <hamur-popover-trigger disabled>${button(`${icon("share-2")}Share`, { attrs: "data-share disabled", variant: "primary", bare: true, small: true })}</hamur-popover-trigger>
          <hamur-popover-portal keep-mounted container="[data-layer]">
            <hamur-popover-positioner data-share-positioner class="z-50 outline-none">
              <hamur-popover-popup class="grid w-96 max-w-[calc(100vw-2rem)] gap-3 rounded-md border bg-popover p-3 text-popover-foreground shadow-md outline-none transition-[opacity,scale] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
                <hamur-popover-title class="block text-[13px] font-medium">Share this project</hamur-popover-title>
                <div class="flex items-center gap-2">
                  ${input('data-share-link readonly aria-label="Share link"', "h-8 font-mono text-xs")}
                  ${button(`${icon("copy")}Copy`, { attrs: "data-share-copy", className: "shrink-0" })}
                </div>
                <ul data-share-notes class="grid gap-1 text-xs text-muted-foreground empty:hidden"></ul>
              </hamur-popover-popup>
            </hamur-popover-positioner>
          </hamur-popover-portal>
        </hamur-popover>
      </div>
      <hamur-splitter data-layout="code" class="flex min-h-0 flex-1">
        <hamur-splitter-panel value="files" aria-label="Files" default-size="220px" min-size="160px" collapsible class="relative flex min-h-0 min-w-40 flex-[var(--size-code-files,0_0_220px)] flex-col overflow-hidden bg-sidebar text-sidebar-foreground">
          ${partHeader(
            "Files",
            iconButton("New file", icon("file-plus"), { attrs: "data-new-file disabled", bar: true }) +
              iconButton("New folder", icon("folder-plus"), { attrs: "data-new-folder disabled", bar: true }),
          )}
          <div data-files-skeleton aria-hidden="true" class="absolute inset-x-0 top-9 grid gap-1 p-1.5">${["w-3/5", "w-4/5", "w-2/5", "w-3/4"].map((width) => `<div class="flex h-7 items-center px-1.5"><div class="h-4 ${width} animate-pulse rounded bg-muted"></div></div>`).join("")}</div>
          <hamur-tree data-files inert aria-label="Files" expand-on-press disallow-empty-selection class="block min-h-0 flex-1 overflow-auto p-1.5 outline-none"></hamur-tree>
        </hamur-splitter-panel>
        <hamur-splitter-separator data-orientation="vertical" class="${SEPARATOR}"></hamur-splitter-separator>
        <hamur-splitter-panel value="editor" aria-label="Editor" min-size="30" class="${PANEL} flex-[var(--size-code-editor,1_1_0px)]">
          <hamur-tabs data-tabs inert class="block h-9 shrink-0 border-b bg-muted/30">
            <hamur-tabs-list activate-on-focus aria-label="Open files" class="flex h-full min-w-0 overflow-x-auto [scrollbar-width:none]"></hamur-tabs-list>
          </hamur-tabs>
          <div class="relative min-h-0 flex-1">
            <div data-editor role="tabpanel" class="absolute inset-0 overflow-hidden"></div>
            <p data-editor-empty class="absolute inset-0 flex items-center justify-center bg-background text-[13px] text-muted-foreground">Loading files…</p>
          </div>
        </hamur-splitter-panel>
      </hamur-splitter>
    </hamur-splitter-panel>
    <hamur-splitter-separator data-orientation="vertical" class="${SEPARATOR} max-lg:hidden"></hamur-splitter-separator>
    <hamur-splitter-panel value="preview" aria-label="Preview" min-size="25" class="${PANEL} flex-[var(--size-page-preview,45_1_0px)] max-lg:in-data-[view=code]:hidden">
      <div class="${BAR}">
        <span data-preview-status class="relative flex size-2 shrink-0 rounded-full bg-muted-foreground/40 data-[status=ready]:bg-emerald-500 data-[status=stopped]:bg-destructive"><span data-preview-label class="sr-only">Preview starting</span></span>
        <hamur-select data-app hidden class="contents">
          <hamur-select-trigger>${button(
            `<hamur-select-value class="truncate font-mono text-xs"></hamur-select-value>${icon("chevron-down", "size-4 text-muted-foreground")}`,
            {
              attrs: 'aria-label="App"',
              bare: true,
              variant: "ghost",
              small: true,
              className: "max-w-48 min-w-0 gap-1.5 text-foreground",
            },
          )}</hamur-select-trigger>
          <hamur-select-portal data-app-portal container="[data-layer]"><hamur-select-positioner class="z-50 outline-none"><hamur-select-popup class="block max-h-80 min-w-(--anchor-width) overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"><hamur-select-list data-app-list class="block"></hamur-select-list></hamur-select-popup></hamur-select-positioner></hamur-select-portal>
        </hamur-select>
        <form data-address class="flex h-8 min-w-0 flex-1 items-center rounded-md bg-muted/50 px-2.5 transition-shadow focus-within:ring-2 focus-within:ring-ring/50">
          <hamur-input class="contents"><input data-preview-path value="/" aria-label="Preview path" spellcheck="false" autocomplete="off" class="h-full min-w-0 flex-1 truncate bg-transparent font-mono text-xs outline-none"></hamur-input>
        </form>
        ${iconButton("Reload", icon("rotate-cw"), { attrs: "data-reload disabled", bar: true })}
        <hamur-toggle-group data-device aria-label="Device" class="flex shrink-0 items-center gap-0.5 max-sm:hidden">
          <hamur-toggle value="desktop"><button type="button" aria-label="Desktop" title="Desktop" class="${TOGGLE}">${icon("monitor")}</button></hamur-toggle>
          <hamur-toggle value="phone"><button type="button" aria-label="Phone" title="Phone" class="${TOGGLE}">${icon("smartphone")}</button></hamur-toggle>
        </hamur-toggle-group>
        ${iconButton("Open in a new tab", icon("arrow-up-right"), { attrs: "data-open disabled", bar: true })}
        ${button(`${icon("rotate-ccw")}<span class="max-sm:hidden">Reset</span>`, { attrs: 'data-reset aria-label="Reset"', variant: "ghost", small: true })}
        ${viewSwitch()}
      </div>
      <hamur-splitter data-layout="preview" orientation="vertical" class="flex min-h-0 flex-1 flex-col">
        <hamur-splitter-panel value="frame" aria-label="App" default-size="70" min-size="20" class="${PANEL} flex-[var(--size-preview-frame,70_1_0px)]">
          <div data-stage data-device="desktop" class="group/stage relative flex min-h-0 flex-1 justify-center data-[device=phone]:bg-muted data-[device=phone]:p-4">
            <iframe data-preview title="Preview" allow="cross-origin-isolated; clipboard-write" class="h-full w-full min-w-0 border-0 bg-white group-data-[device=phone]/stage:w-[390px] group-data-[device=phone]/stage:rounded-md group-data-[device=phone]/stage:border group-data-[device=phone]/stage:shadow-sm in-data-dragging:pointer-events-none"></iframe>
            <div data-boot class="absolute inset-0 z-10 flex items-center justify-center bg-background/95 p-6 backdrop-blur-sm">
              <div class="grid w-80 max-w-full gap-3 rounded-md border bg-card p-4 text-card-foreground shadow-sm">
                <h2 class="text-[13px] font-medium">Starting the playground</h2>
                <ol aria-live="polite" aria-label="Starting the app" class="grid">${BOOT_STEPS.map(step).join("")}</ol>
                <p data-status-error hidden role="alert" class="border-t pt-3 text-xs text-destructive"></p>
                <div class="flex justify-end gap-2 empty:hidden">${button(`${icon("rotate-cw")}Retry`, { attrs: "data-retry hidden", small: true })}${button(`${icon("play")}Restart`, { attrs: "data-restart hidden", small: true })}</div>
              </div>
            </div>
          </div>
        </hamur-splitter-panel>
        <hamur-splitter-separator data-orientation="horizontal" class="${SEPARATOR}"></hamur-splitter-separator>
        <hamur-splitter-panel value="output" aria-label="Output" default-size="30" min-size="15" collapsed-size="36px" collapsible class="${PANEL} flex-[var(--size-preview-output,30_1_0px)]">
          ${partHeader(
            "Output",
            iconButton("Clear", icon("eraser"), { attrs: "data-output-clear", bar: true }) +
              iconButton(
                "Collapse",
                `<span class="flex transition-transform in-data-collapsed:rotate-180">${icon("chevron-down")}</span>`,
                { attrs: "data-output-collapse", bar: true },
              ),
          )}
          <pre data-output class="min-h-0 flex-1 overflow-auto bg-background [scrollbar-gutter:stable] px-3 py-2 font-mono text-xs leading-normal break-all whitespace-pre-wrap"></pre>
          <form data-command class="flex h-9 shrink-0 items-center gap-2 border-t px-3 focus-within:bg-muted/50 in-data-collapsed:hidden">
            <span aria-hidden="true" class="font-mono text-xs text-muted-foreground">$</span>
            <hamur-input class="contents"><input data-command-line readonly aria-label="Command" placeholder="bun add zod" spellcheck="false" autocomplete="off" autocapitalize="off" class="h-full min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground"></hamur-input>
          </form>
        </hamur-splitter-panel>
      </hamur-splitter>
    </hamur-splitter-panel>
  </hamur-splitter>
</div>
<hamur-menu id="play-row-menu" data-row-actions class="contents">
  <hamur-menu-portal keep-mounted container="[data-layer]">
    <hamur-menu-positioner data-row-positioner class="z-50 outline-none">
      <hamur-menu-popup class="${MENU_POPUP}">
        <hamur-menu-item data-row-action="rename" class="${MENU_ITEM}">${icon("pencil")}Rename</hamur-menu-item>
        <hamur-menu-item data-row-action="new-file" class="${MENU_ITEM}">${icon("file-plus")}New file here</hamur-menu-item>
        <hamur-menu-item data-row-action="new-folder" class="${MENU_ITEM}">${icon("folder-plus")}New folder here</hamur-menu-item>
        <div role="separator" class="-mx-1 my-1 h-px bg-border"></div>
        <hamur-menu-item data-row-action="delete" class="${MENU_ITEM} text-destructive data-highlighted:text-destructive [&_svg]:text-destructive">${icon("trash-2")}Delete</hamur-menu-item>
      </hamur-menu-popup>
    </hamur-menu-positioner>
  </hamur-menu-portal>
</hamur-menu>
<hamur-toast data-toasts class="contents">
  <hamur-toast-portal>
    <hamur-toast-viewport class="fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none">
      <template data-template="toast">
        <hamur-toast-toast class="block rounded-md border bg-popover p-3 text-popover-foreground shadow-md transition-all duration-200 data-ending-style:translate-y-2 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0">
          <hamur-toast-content class="flex items-start gap-3">
            <div class="grid min-w-0 flex-1 gap-0.5">
              <hamur-toast-title class="block text-[13px] font-medium"></hamur-toast-title>
              <hamur-toast-description class="block text-xs text-muted-foreground empty:hidden"></hamur-toast-description>
            </div>
            <hamur-toast-close><button type="button" aria-label="Dismiss" class="${ICON_BUTTON}">${icon("x", "size-3.5")}</button></hamur-toast-close>
          </hamur-toast-content>
        </hamur-toast-toast>
      </template>
    </hamur-toast-viewport>
  </hamur-toast-portal>
</hamur-toast>
<div data-layer class="contents"></div>
<hamur-alert-dialog data-ask class="contents">
  <hamur-alert-dialog-portal keep-mounted container="[data-layer]">
    <hamur-alert-dialog-backdrop class="fixed inset-0 z-50 block bg-black/50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"></hamur-alert-dialog-backdrop>
    <hamur-alert-dialog-popup class="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-md border bg-background p-6 shadow-lg outline-none transition duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
      <div class="grid gap-1.5">
        <hamur-alert-dialog-title data-ask-title class="block text-base font-semibold"></hamur-alert-dialog-title>
        <hamur-alert-dialog-description data-ask-description class="block text-[13px] text-muted-foreground"></hamur-alert-dialog-description>
      </div>
      <div class="flex justify-end gap-2">
        <hamur-alert-dialog-close>${button("Cancel", { bare: true })}</hamur-alert-dialog-close>
        <hamur-alert-dialog-close>${button("", { attrs: "data-ask-action", variant: "primary", bare: true })}</hamur-alert-dialog-close>
      </div>
    </hamur-alert-dialog-popup>
  </hamur-alert-dialog-portal>
</hamur-alert-dialog>
${FILE_KINDS.map(treeFile).join("")}${treeFolder()}${TREE_FIELD}${FILE_KINDS.map(tab).join("")}${appItem()}`,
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
