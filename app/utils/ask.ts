import { BUTTON_DESTRUCTIVE, BUTTON_PRIMARY } from "./ui.ts"

export interface Question {
  title: string
  description: string
  action: string
  destructive?: boolean
}

type AlertDialog = HTMLElement & { open?: boolean }

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** Opens the page's one `hamur-alert-dialog` with `question`; true for the action, false for Cancel, Escape or a click outside. */
export function ask(
  dialog: AlertDialog,
  { title, description, action, destructive = false }: Question,
): Promise<boolean> {
  const document = dialog.ownerDocument
  return new Promise((resolve) => {
    let closed = false
    let button: HTMLButtonElement | null = null
    const changed = (event: Event) => {
      const { value, details } = (event as CustomEvent<{ value: boolean; details: { reason: string; event: Event } }>)
        .detail
      if (value) return
      closed = true
      dialog.removeEventListener("openchange", changed)
      // `open` set as a property holds the dialog open until it is set back; the close press only asks for it.
      dialog.open = false
      const target = details.event.target
      resolve(details.reason === "close-press" && button !== null && target instanceof Node && button.contains(target))
    }
    const fill = async () => {
      // A closed dialog keeps its portal's children out of the document; they come back, in the body, once it opens.
      let found = document.querySelector<HTMLButtonElement>("[data-ask-action]")
      while (!closed && !found) {
        await frame()
        found = document.querySelector<HTMLButtonElement>("[data-ask-action]")
      }
      if (closed || !found) return
      button = found
      document.querySelector("hamur-alert-dialog-title")!.textContent = title
      document.querySelector("hamur-alert-dialog-description")!.textContent = description
      button.textContent = action
      button.className = destructive ? BUTTON_DESTRUCTIVE : BUTTON_PRIMARY
    }
    dialog.addEventListener("openchange", changed)
    dialog.open = true
    void fill()
  })
}
