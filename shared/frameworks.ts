/** The base projects the playground offers, each a framework `hamur init --framework` takes; the first is the default. */
export const FRAMEWORKS = ["html"] as const

export type Framework = (typeof FRAMEWORKS)[number]

export const isFramework = (name: string): name is Framework => (FRAMEWORKS as readonly string[]).includes(name)
