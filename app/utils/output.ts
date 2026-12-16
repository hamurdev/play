import { parseAnsi, type AnsiStyle } from "../../shared/ansi.ts"

const MAX_LINES = 5000

/** The merged output of `hamur dev` and of every install, its colours kept, its last 5,000 lines. */
export class Output {
  #style: AnsiStyle = {}
  #line: HTMLElement

  constructor(private readonly root: HTMLElement) {
    this.#line = this.#newLine()
  }

  write(text: string): void {
    const follow = this.root.scrollHeight - this.root.scrollTop - this.root.clientHeight < 24
    const { segments, style } = parseAnsi(text, this.#style)
    this.#style = style
    for (const segment of segments) {
      segment.text.split("\n").forEach((part, index) => {
        if (index > 0) {
          this.#line.append("\n")
          this.#line = this.#newLine()
        }
        if (part) this.#line.append(piece(part, segment.style))
      })
    }
    while (this.root.childElementCount > MAX_LINES) this.root.firstElementChild!.remove()
    if (follow) this.root.scrollTop = this.root.scrollHeight
  }

  text(): string {
    return this.root.textContent ?? ""
  }

  #newLine(): HTMLElement {
    const line = document.createElement("div")
    this.root.append(line)
    return line
  }
}

function piece(text: string, style: AnsiStyle): Node {
  const classes = [style.color && `ansi-${style.color}`, style.bold && "ansi-bold", style.dim && "ansi-dim"].filter(
    Boolean,
  )
  if (!classes.length) return document.createTextNode(text)
  const span = document.createElement("span")
  span.className = classes.join(" ")
  span.textContent = text
  return span
}
