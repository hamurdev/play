import type { PlayState } from "../store.ts"

/** The boot steps' `data-state` and `data-ms`, the error line, and Retry and Restart. */
export function createSteps(island: HTMLElement): (state: PlayState) => void {
  const errorLine = island.querySelector<HTMLElement>("[data-status-error]")!
  const retry = island.querySelector<HTMLButtonElement>("[data-retry]")!
  const restart = island.querySelector<HTMLButtonElement>("[data-restart]")!
  return ({ boot, error, dev }) => {
    for (const { step, state, ms } of boot) {
      const item = island.querySelector<HTMLElement>(`[data-step="${step}"]`)!
      if (state === "waiting") delete item.dataset.state
      else item.dataset.state = state
      if (ms === undefined) {
        delete item.dataset.ms
        item.removeAttribute("title")
      } else {
        item.dataset.ms = String(ms)
        item.title = `${ms} ms`
      }
    }
    errorLine.textContent = error ?? ""
    errorLine.hidden = error === undefined
    retry.hidden = dev.kind !== "ready" || boot.find((item) => item.step === "ready")?.state !== "failed"
    restart.hidden = dev.kind !== "exited"
  }
}
