import { BOOT_STEPS, type BootStep } from "../../shared/boot.ts"
import type { DevState } from "./boot.ts"

export type StepState = "waiting" | "running" | "done" | "failed"

export interface Tab {
  path: string
  /** Set by the editor's first change after a load or a save, cleared by the save. */
  unsaved: boolean
  /** The runtime changed the file while the tab had unsaved text. */
  changedInProject: boolean
}

export interface PlayState {
  boot: { step: BootStep; state: StepState; ms?: number; detail?: string }[]
  error?: string
  dev: DevState
  tabs: Tab[]
  active?: string
  expanded: ReadonlySet<string>
  preview: { path: string; live: boolean }
  /** The workspace apps, folders of the project (`""` for its root). */
  apps: string[]
  layers: string[]
  /** The app `hamur dev` runs in. */
  app?: string
}

export interface Store {
  get(): PlayState
  set(patch: Partial<PlayState>): void
  subscribe(listener: (state: PlayState) => void): () => void
}

export function createStore(): Store {
  let state: PlayState = {
    boot: BOOT_STEPS.map((step) => ({ step, state: "waiting" })),
    dev: { kind: "starting" },
    tabs: [],
    expanded: new Set(),
    preview: { path: "/", live: false },
    apps: [],
    layers: [],
  }
  const listeners = new Set<(state: PlayState) => void>()
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch }
      for (const listener of [...listeners]) listener(state)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
