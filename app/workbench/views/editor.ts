import type { EditorState } from "@codemirror/state"

/**
 * One `EditorState` per open tab, so each keeps its text and its undo history; the shown tab's latest state is in the
 * view, and comes back here when another tab is shown.
 */
export class EditorStates {
  readonly #states = new Map<string, EditorState>()
  #kept = new Map<string, string>()

  constructor(private readonly create: (path: string, text: string) => EditorState) {}

  /** The unsaved text a draft kept for its tabs, which their first state starts from. */
  keep(unsaved: Record<string, string>): void {
    this.#kept = new Map(Object.entries(unsaved))
  }

  /** The tab's state, made the first time from its kept text or else `text`. */
  get(path: string, text: () => string): EditorState {
    let state = this.#states.get(path)
    if (!state) {
      state = this.create(path, this.#kept.get(path) ?? text())
      this.#kept.delete(path)
      this.#states.set(path, state)
    }
    return state
  }

  set(path: string, state: EditorState): void {
    this.#states.set(path, state)
  }

  /** The text of a tab that is not shown. */
  text(path: string): string | undefined {
    return this.#states.get(path)?.doc.toString() ?? this.#kept.get(path)
  }

  /** A file of an open tab moved: its state, undo history and all, goes with it. */
  moved(from: string, to: string): void {
    for (const map of [this.#states, this.#kept] as Map<string, unknown>[]) {
      if (!map.has(from)) continue
      map.set(to, map.get(from))
      map.delete(from)
    }
  }

  /** The project changed the file of a tab with no unsaved text. */
  reload(path: string, text: string): void {
    const state = this.#states.get(path)
    if (state) this.#states.set(path, state.update({ changes: { from: 0, to: state.doc.length, insert: text } }).state)
  }

  /** Forgets the tabs that are closed. */
  only(open: ReadonlySet<string>): void {
    for (const map of [this.#states, this.#kept] as Map<string, unknown>[])
      for (const path of [...map.keys()]) if (!open.has(path)) map.delete(path)
  }
}
