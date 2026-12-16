import { useRequestURL } from "@hamur/adapter-html"
import { frameworkOf } from "../../shared/frameworks.ts"
import { playPage } from "../play.ts"

export const meta = { hydrate: "islands" }

export default function Play(): string {
  const { framework, note } = frameworkOf(useRequestURL().searchParams.get("framework"))
  return playPage({ framework, notes: note ? [note] : [] })
}
