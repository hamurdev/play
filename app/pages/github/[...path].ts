import { notFound, useRequestURL } from "@hamur/adapter-html"
import { FRAMEWORKS } from "../../../shared/frameworks.ts"
import { parseGitHubPath } from "../../../shared/github.ts"
import { playPage } from "../../play.ts"

export const meta = { hydrate: "islands" }

export default function Import(): string {
  const github = parseGitHubPath(useRequestURL().pathname)
  if (!github) return notFound()
  return playPage({ framework: FRAMEWORKS[0], notes: [], github })
}
