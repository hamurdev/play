export const LAYOUT_KEY = "hamur-play:layout"

/** One splitter's panel sizes in percent, by panel. */
export type Sizes = Record<string, number>

type Store = Pick<Storage, "getItem" | "setItem">

const isSizes = (value: unknown): value is Sizes =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((size) => typeof size === "number" && Number.isFinite(size) && size >= 0)

/** The sizes of each splitter root, by its name, as `localStorage["hamur-play:layout"]` keeps them; a window without storage keeps none. */
export class Layout {
  #roots: Record<string, Sizes>

  constructor(private readonly storage: Store | undefined) {
    this.#roots = read(storage)
  }

  sizes(root: string): Sizes | undefined {
    return this.#roots[root]
  }

  save(root: string, sizes: Sizes): void {
    if (!isSizes(sizes)) return
    this.#roots = { ...this.#roots, [root]: { ...sizes } }
    try {
      this.storage?.setItem(LAYOUT_KEY, JSON.stringify(this.#roots))
    } catch {}
  }
}

/**
 * The page's head script: before the first paint, each saved size becomes `--size-<root>-<panel>` on `<html>`, the flex its
 * panel's class reads until the splitter writes the same. It runs alone before any module, so it names the key itself.
 */
export function applySavedSizes(): void {
  try {
    const roots: Record<string, object> = JSON.parse(localStorage.getItem("hamur-play:layout") ?? "{}")
    for (const [root, sizes] of Object.entries(roots ?? {}))
      for (const [panel, size] of Object.entries(sizes ?? {}))
        if (typeof size === "number" && Number.isFinite(size) && size >= 0)
          document.documentElement.style.setProperty(`--size-${root}-${panel}`, `${size} 1 0px`)
  } catch {}
}

function read(storage: Store | undefined): Record<string, Sizes> {
  let parsed: unknown
  try {
    parsed = JSON.parse(storage?.getItem(LAYOUT_KEY) ?? "{}")
  } catch {
    return {}
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, Sizes] => isSizes(entry[1])))
}
