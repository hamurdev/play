import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search"
import { Compartment, EditorState, RangeSetBuilder, StateField, type Extension } from "@codemirror/state"
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view"
import { highlight } from "hamur/markdown/highlight"
import type { MdNode } from "hamur/markdown"
import { languageOf } from "../../../shared/project.ts"

const marks = new Map<string, Decoration>()
const mark = (name: string) => {
  let found = marks.get(name)
  if (!found) marks.set(name, (found = Decoration.mark({ class: name })))
  return found
}

/** The `tok-<kind>` spans of Hamur's tokenizer as marks over the document. */
function tokenMarks(code: string, language: string): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const lines = language ? highlight(code, language) : undefined
  if (!lines) return builder.finish()
  let at = 0
  const walk = (node: MdNode): void => {
    if (typeof node === "string") {
      at += node.length
      return
    }
    const [, props, ...children] = node
    const name = typeof props.class === "string" && props.class.startsWith("tok-") ? props.class : undefined
    const from = at
    for (const child of children) walk(child)
    if (name && at > from) builder.add(from, at, mark(name))
  }
  for (const line of lines) walk(line)
  return builder.finish()
}

const colours = (language: string): Extension =>
  StateField.define<DecorationSet>({
    create: (state) => tokenMarks(state.doc.toString(), language),
    update: (value, transaction) =>
      transaction.docChanged ? tokenMarks(transaction.state.doc.toString(), language) : value,
    provide: (field) => EditorView.decorations.from(field),
  })

/** Where the types of the shown tab go once their worker runs. */
export const typesSlot = new Compartment()

export interface EditorEvents {
  save(): void
  change(): void
}

/** The state of one tab: the file's text, its undo history and the colours of its language. */
export function editorState(path: string, text: string, events: EditorEvents): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            events.save()
            return true
          },
        },
        indentWithTab,
        ...searchKeymap,
        ...historyKeymap,
        ...defaultKeymap,
      ]),
      EditorState.tabSize.of(2),
      colours(languageOf(path)),
      typesSlot.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) events.change()
      }),
    ],
  })
}

/** The view, mounted with an empty tab's gutter so that the first file opened does not move the text. */
export function createEditor(parent: HTMLElement): EditorView {
  return new EditorView({ parent, state: editorState("", "", { save() {}, change() {} }) })
}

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
