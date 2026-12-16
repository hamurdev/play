import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search"
import { EditorState, RangeSetBuilder, StateField, type Extension } from "@codemirror/state"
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
import { languageOf } from "../../shared/project.ts"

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
      EditorView.updateListener.of((update) => {
        if (update.docChanged) events.change()
      }),
    ],
  })
}

export function createEditor(parent: HTMLElement): EditorView {
  return new EditorView({ parent, state: EditorState.create({ doc: "" }) })
}
