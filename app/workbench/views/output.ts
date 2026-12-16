import { parseAnsi, type AnsiStyle } from "../../../shared/ansi.ts"
import { outputLine, type OutputLine } from "../../../shared/output.ts"

const MAX_LINES = 5000

export interface OutputOptions {
  /** Runs `flush` before the next paint; `requestAnimationFrame` in a page. */
  schedule?: (flush: () => void) => void
  /** Called after a flush with the last line that has text, for the boot card's detail line. */
  lastLine?: (line: string) => void
}

/**
 * The merged output of `hamur dev` and of every install, its colours kept, its last 5,000 lines, appended once per frame;
 * the runtime's note of a `process.exit` is dim and its stack left out (`outputLine`).
 */
export class Output {
  #style: AnsiStyle = {}
  #line: HTMLElement
  #pending: string[] = []
  #kind: OutputLine = "text"
  readonly #schedule: (flush: () => void) => void
  readonly #lastLine: ((line: string) => void) | undefined

  constructor(
    private readonly root: HTMLElement,
    { schedule = (flush) => requestAnimationFrame(flush), lastLine }: OutputOptions = {},
  ) {
    this.#schedule = schedule
    this.#lastLine = lastLine
    this.#line = this.#newLine()
  }

  write(text: string): void {
    if (this.#pending.push(text) === 1) this.#schedule(() => this.#flush())
  }

  /** Empties Output; what was written and not drawn yet goes too. */
  clear(): void {
    this.#pending = []
    this.#kind = "text"
    this.root.replaceChildren()
    this.#line = this.#newLine()
  }

  #flush(): void {
    const texts = this.#pending
    if (!texts.length) return
    this.#pending = []
    const follow = this.root.scrollHeight - this.root.scrollTop - this.root.clientHeight < 24
    const { segments, style } = parseAnsi(texts.join(""), this.#style)
    this.#style = style
    for (const segment of segments) {
      segment.text.split("\n").forEach((part, index) => {
        if (index > 0) {
          this.#end()
          this.#line = this.#newLine()
        }
        if (part) this.#line.append(piece(part, segment.style))
      })
    }
    while (this.root.childElementCount > MAX_LINES) this.root.firstElementChild!.remove()
    if (follow) this.root.scrollTop = this.root.scrollHeight
    if (this.#lastLine) {
      let line: Element | null = this.#line
      while (line && !line.textContent?.trim()) line = line.previousElementSibling
      this.#lastLine(line?.textContent?.trim() ?? "")
    }
  }

  #end(): void {
    const line = this.#line
    const text = line.textContent ?? ""
    this.#kind = outputLine(text, this.#kind)
    if (this.#kind === "stack") return line.remove()
    if (this.#kind === "exit") {
      line.textContent = text.trim()
      line.dataset.planned = ""
    }
    line.append("\n")
  }

  #newLine(): HTMLElement {
    const line = document.createElement("div")
    this.root.append(line)
    return line
  }
}

function piece(text: string, style: AnsiStyle): Node {
  const ansi = [style.color, style.bold && "bold", style.dim && "dim"].filter(Boolean)
  if (!ansi.length) return document.createTextNode(text)
  const span = document.createElement("span")
  span.dataset.ansi = ansi.join(" ")
  span.textContent = text
  return span
}
