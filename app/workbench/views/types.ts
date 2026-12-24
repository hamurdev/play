import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete"
import { linter } from "@codemirror/lint"
import { StateEffect, type Extension } from "@codemirror/state"
import { hoverTooltip, type EditorView } from "@codemirror/view"
import type { Types } from "../types/client.ts"
import type { CompletionItem } from "../types/service.ts"

const CHECK_DELAY_MS = 500

/** Checks the shown tab again although its text is the same. */
export const recheck = StateEffect.define<null>()

const SCRIPT = /\.[cm]?[jt]sx?$/
const WORD = /^[\w$]*$/

function describe({ code, text }: { code: string; text: string }): HTMLElement {
  const dom = document.createElement("div")
  dom.className = "cm-type"
  dom.append(Object.assign(document.createElement("code"), { textContent: code }))
  if (text) dom.append(Object.assign(document.createElement("p"), { textContent: text }))
  return dom
}

/** Problems, completions and types on hover for the shown tab, which `shown` names. */
export function typesExtension(types: Types, shown: () => string | undefined): Extension {
  const script = () => {
    const path = shown()
    return path !== undefined && SCRIPT.test(path) ? path : undefined
  }

  const complete = async (context: CompletionContext): Promise<CompletionResult | null> => {
    const path = script()
    const { state, pos, explicit } = context
    if (path === undefined || !(explicit || context.matchBefore(/[\w$.'"`/@#<]$/))) return null
    const found = await types.ask("completions", path, pos)
    if (!found || context.aborted) return null
    const option = ({ label, type, boost, insert }: CompletionItem): Completion => ({
      label,
      type,
      boost,
      info: async () => {
        const details = await types.ask("details", path, pos, label)
        return details ? describe(details) : null
      },
      ...(insert
        ? {
            apply: (view: EditorView, _: Completion, from: number, to: number) =>
              view.dispatch({
                changes: { from: insert.from, to: insert.to + to - pos, insert: insert.text },
                selection: { anchor: insert.from + insert.text.length },
                userEvent: "input.complete",
              }),
          }
        : {}),
    })
    return {
      from: found.from,
      options: found.items.map(option),
      ...(WORD.test(state.sliceDoc(found.from, pos)) ? { validFor: WORD } : {}),
    }
  }

  return [
    linter(
      async (view) => {
        const path = script()
        const problems = path === undefined ? undefined : await types.ask("problems", path)
        const { length } = view.state.doc
        return (problems ?? []).map(({ from, to, ...problem }) => ({
          ...problem,
          from: Math.min(from, length),
          to: Math.min(to, length),
        }))
      },
      {
        delay: CHECK_DELAY_MS,
        needsRefresh: ({ transactions }) =>
          transactions.some(({ effects }) => effects.some((effect) => effect.is(recheck))),
      },
    ),
    autocompletion({ override: [complete] }),
    hoverTooltip(async (_, pos) => {
      const path = script()
      const hover = path === undefined ? undefined : await types.ask("hover", path, pos)
      if (!hover) return null
      return { pos: hover.from, end: hover.to, above: true, create: () => ({ dom: describe(hover) }) }
    }),
  ]
}
