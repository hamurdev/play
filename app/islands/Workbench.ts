import { defineIsland } from "@hamur/adapter-html"
import { BOOT_STEPS, type BootStep } from "../../shared/boot.ts"

export interface WorkbenchProps {
  version: string
  frameworks: string[]
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!)

const STEP_LABELS: Record<BootStep, string> = {
  boot: "Runtime",
  files: "Files",
  deps: "Packages",
  dev: "hamur dev",
  ready: "Ready",
}

export default defineIsland<WorkbenchProps>({
  render: ({ version, frameworks }) => `<div class="play">
  <header class="play-bar">
    <strong class="play-name">Hamur playground</strong>
    <label class="play-framework">Framework <select data-framework>${frameworks
      .map((name) => `<option value="${escape(name)}">${escape(name)}</option>`)
      .join("")}</select></label>
    <button type="button" data-share disabled>Share</button>
    <span class="play-version">hamur ${escape(version)}</span>
  </header>
  <nav class="play-files" aria-label="Files">
    <div class="play-files-actions">
      <button type="button" data-new-file disabled>New file</button>
      <button type="button" data-new-folder disabled>New folder</button>
    </div>
    <ul data-files></ul>
  </nav>
  <section class="play-editor" aria-label="Editor">
    <div class="play-tabs" role="tablist" data-tabs></div>
    <div class="play-code" data-editor></div>
  </section>
  <section class="play-preview" aria-label="Preview">
    <form class="play-address" data-address>
      <input data-preview-path value="/" aria-label="Preview path" spellcheck="false">
      <button type="submit">Go</button>
      <a data-open target="_blank" rel="noopener" hidden>Open in a new tab</a>
    </form>
    <iframe data-preview title="Preview" allow="cross-origin-isolated; clipboard-write"></iframe>
  </section>
  <section class="play-output" aria-label="Output"><pre data-output></pre></section>
  <footer class="play-status" aria-live="polite">
    <ol class="play-steps">${BOOT_STEPS.map((step) => `<li data-step="${step}">${STEP_LABELS[step]}</li>`).join("")}</ol>
    <p data-status-error hidden></p>
    <ul data-status-notes hidden></ul>
    <div data-share-result hidden><input data-share-link readonly aria-label="Share link"><ul data-share-notes></ul></div>
  </footer>
</div>`,
  hydrate(el, props) {
    let stop: (() => void) | undefined
    let gone = false
    void import("../utils/workbench.ts").then(({ startWorkbench }) => {
      if (!gone) stop = startWorkbench(el, props)
    })
    return () => {
      gone = true
      stop?.()
    }
  },
})
