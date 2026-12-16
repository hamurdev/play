const CONTROL =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap outline-none transition-[color,background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"

const VARIANTS = {
  outline: `${CONTROL} border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground focus-visible:border-ring dark:border-input dark:bg-input/30 dark:hover:bg-input/50`,
  primary: `${CONTROL} bg-primary text-primary-foreground shadow-xs hover:bg-primary/90 data-[variant=destructive]:bg-destructive data-[variant=destructive]:text-white data-[variant=destructive]:hover:bg-destructive/90 data-[variant=destructive]:focus-visible:ring-destructive/30`,
}

export const ICON_BUTTON =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5"

export const INPUT =
  "h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"

interface ButtonOptions {
  /** Attributes written as they are, such as `data-share disabled`. */
  attrs?: string
  variant?: keyof typeof VARIANTS
  /** Classes after the variant's. */
  className?: string
  type?: "button" | "submit"
  /** The `<button>` alone, for a part that wraps it itself (a trigger, a close). */
  bare?: boolean
}

const isDisabled = (attrs: string) => /(?:^|\s)disabled(?:\s|$)/.test(attrs)

/** A `hamur-button` around a `<button>`; `content` is markup. A `disabled` in `attrs` disables both. */
export function button(
  content: string,
  { attrs = "", variant = "outline", className = "", type = "button", bare = false }: ButtonOptions = {},
): string {
  const native = `<button type="${type}" ${attrs} class="${VARIANTS[variant]} ${className}">${content}</button>`
  return bare ? native : `<hamur-button${isDisabled(attrs) ? " disabled" : ""}>${native}</hamur-button>`
}

/** A square button that shows only `icon`, named by `label` for screen readers and in its title. */
export function iconButton(
  label: string,
  icon: string,
  { attrs = "", className = "" }: Pick<ButtonOptions, "attrs" | "className"> = {},
): string {
  return `<hamur-button${isDisabled(attrs) ? " disabled" : ""}><button type="button" ${attrs} aria-label="${label}" title="${label}" class="${ICON_BUTTON} ${className}">${icon}</button></hamur-button>`
}

/** A `hamur-input` around an `<input>`. */
export function input(attrs: string, className = ""): string {
  return `<hamur-input class="contents"><input ${attrs} class="${INPUT} ${className}"></hamur-input>`
}

/** The bar on top of a panel: its title, then `actions` at the right. */
export function panelHeader(title: string, actions = ""): string {
  return `<div class="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs font-medium text-muted-foreground"><span class="mr-auto flex items-center gap-2">${title}</span>${actions}</div>`
}

export const SEPARATOR =
  "relative z-10 shrink-0 bg-border outline-none transition-colors after:absolute hover:bg-ring focus-visible:bg-ring data-dragging:bg-ring data-[orientation=horizontal]:h-px data-[orientation=horizontal]:cursor-row-resize data-[orientation=horizontal]:after:inset-x-0 data-[orientation=horizontal]:after:-inset-y-1 data-[orientation=vertical]:w-px data-[orientation=vertical]:cursor-col-resize data-[orientation=vertical]:after:inset-y-0 data-[orientation=vertical]:after:-inset-x-1"
