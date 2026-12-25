import { unknownFramework } from "./boot.ts"

/** The base projects the playground offers, each a framework `hamur init --framework` takes; the first is the default. */
export const FRAMEWORKS = ["html", "react", "preact", "vue", "svelte", "solid", "angular", "qwik"] as const

export type Framework = (typeof FRAMEWORKS)[number]

export const isFramework = (name: string): name is Framework => (FRAMEWORKS as readonly string[]).includes(name)

/** The framework `?framework=` asks for; an unknown name gives the default and the note that says so. */
export function frameworkOf(asked: string | null): { framework: Framework; note?: string } {
  if (asked === null || isFramework(asked)) return { framework: asked ?? FRAMEWORKS[0] }
  return { framework: FRAMEWORKS[0], note: unknownFramework(asked, FRAMEWORKS) }
}
