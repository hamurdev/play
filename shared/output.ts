/** How Output shows a finished line: as it is, as the runtime's note that a process called `process.exit`, or left out as that note's stack. */
export type OutputLine = "text" | "exit" | "stack"

const EXIT = /^(?:\S+: )*process\.exit called$/
const FRAME = /^\s+at /

/**
 * The runtime ends a process that calls `process.exit` by throwing `process.exit called` and prints it with its stack, as
 * hamur dev does for every planned restart; that is no error, so the line is shown dim and its stack is left out.
 */
export function outputLine(text: string, previous: OutputLine): OutputLine {
  if (EXIT.test(text.trim())) return "exit"
  if (previous !== "text" && FRAME.test(text)) return "stack"
  return "text"
}
