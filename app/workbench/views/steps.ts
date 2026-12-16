import { badgeOf, LIVENESS_LABELS, livenessOf } from "../status.ts"
import type { PlayState } from "../store.ts"

/**
 * The boot card over the frame (its steps' `data-state` and `data-ms`, the error, Retry and Restart), Code's status badge
 * and the preview's status dot. The card shows until the frame's first load, and again when `hamur dev` exits.
 */
export function createSteps(island: HTMLElement): (state: PlayState) => void {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => island.querySelector<T>(selector)!
  const card = find("[data-boot]")
  const errorLine = find("[data-status-error]")
  const retry = find<HTMLButtonElement>("[data-retry]")
  const restart = find<HTMLButtonElement>("[data-restart]")
  const badge = find("[data-status]")
  const dot = find("[data-preview-status]")
  const dotLabel = find("[data-preview-label]")
  return (current) => {
    const { boot, error, dev, preview } = current
    for (const { step, state, ms } of boot) {
      const item = find(`[data-step="${step}"]`)
      item.dataset.state = state
      if (ms === undefined) delete item.dataset.ms
      else item.dataset.ms = String(ms)
      find(`[data-step="${step}"] [data-step-ms]`).textContent = ms === undefined ? "" : `${ms} ms`
      if (state !== "running") find(`[data-step="${step}"] [data-step-detail]`).textContent = ""
    }
    errorLine.textContent = error ?? ""
    errorLine.hidden = error === undefined
    retry.hidden = dev.kind !== "ready" || boot.find((item) => item.step === "ready")?.state !== "failed"
    restart.hidden = dev.kind !== "exited"
    card.hidden = preview.live
    badge.dataset.status = badgeOf(current)
    const liveness = livenessOf(current)
    dot.dataset.status = liveness
    dotLabel.textContent = LIVENESS_LABELS[liveness]
  }
}

/** The muted line under the running step: Output's last line while `hamur dev` starts. */
export function stepDetail(island: HTMLElement, state: PlayState, line: string): void {
  const running = state.boot.find((item) => item.state === "running")
  if (running?.step !== "dev") return
  island.querySelector(`[data-step="dev"] [data-step-detail]`)!.textContent = line
}
