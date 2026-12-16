export interface AnsiStyle {
  bold?: boolean
  dim?: boolean
  color?: string
}

export interface AnsiSegment {
  text: string
  style: AnsiStyle
}

const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]

const ESCAPE = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r/g

/** Text with its SGR colours read into styles; other escape sequences and carriage returns are dropped. */
export function parseAnsi(text: string, style: AnsiStyle = {}): { segments: AnsiSegment[]; style: AnsiStyle } {
  const segments: AnsiSegment[] = []
  let current = { ...style }
  let from = 0
  const push = (to: number) => {
    if (to > from) segments.push({ text: text.slice(from, to), style: current })
  }
  for (const match of text.matchAll(ESCAPE)) {
    push(match.index!)
    from = match.index! + match[0].length
    if (match[2] === "m") current = applySgr(current, match[1] ?? "")
  }
  push(text.length)
  return { segments, style: current }
}

function applySgr(style: AnsiStyle, params: string): AnsiStyle {
  const next = { ...style }
  for (const param of (params || "0").split(";").map(Number)) {
    if (param === 0) {
      delete next.bold
      delete next.dim
      delete next.color
    } else if (param === 1) next.bold = true
    else if (param === 2) next.dim = true
    else if (param === 22) {
      delete next.bold
      delete next.dim
    } else if (param >= 30 && param <= 37) next.color = COLORS[param - 30]
    else if (param >= 90 && param <= 97) next.color = `bright-${COLORS[param - 90]}`
    else if (param === 39) delete next.color
  }
  return next
}
