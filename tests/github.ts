import { GITHUB_API, GITHUB_RAW } from "../shared/github.ts"

export const GITHUB_ORIGINS = [GITHUB_API, GITHUB_RAW]

export interface Repository {
  owner: string
  repo: string
  commit: string
  /** The repository's files at `commit`, by their path from its root. */
  files: Record<string, string | Uint8Array>
  /** Tags that name `commit`. */
  tags?: string[]
  /** Tree entries that are not plain files: a submodule (`commit`) or a symlink (mode `120000`). */
  extra?: { path: string; type: "blob" | "commit"; mode: string; size?: number }[]
}

export interface StandIn {
  answer(url: string): Promise<Response>
  /** Every URL asked, in order. */
  readonly asked: string[]
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-reset",
}

/**
 * GitHub's API and raw hosts for one repository: the commit answers for `HEAD`, `main`, its tags and its own SHA, any other ref
 * is GitHub's 422, any other repository a 404. `before` answers a URL first when it returns a response.
 */
export function gitHubStandIn(repository: Repository, before?: (url: string) => Response | undefined): StandIn {
  const asked: string[] = []
  const encoder = new TextEncoder()
  const { owner, repo, commit, files } = repository
  const api = `${GITHUB_API}/repos/${owner}/${repo}`
  const raw = `${GITHUB_RAW}/${owner}/${repo}/${commit}/`
  const tree = `tree-of-${commit}`
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { ...CORS, "content-type": "application/json" } })

  const answer = async (url: string): Promise<Response> => {
    asked.push(url)
    const early = before?.(url)
    if (early) return early
    if (url === api) return json({ full_name: `${owner}/${repo}` })
    if (url.startsWith(`${api}/commits/`)) {
      const ref = decodeURIComponent(url.slice(`${api}/commits/`.length))
      if (ref !== "HEAD" && ref !== "main" && ref !== commit && !repository.tags?.includes(ref))
        return json({ message: `No commit found for SHA: ${ref}` }, 422)
      return json({ sha: commit, commit: { tree: { sha: tree } } })
    }
    if (url === `${api}/git/trees/${tree}?recursive=1`) {
      const folders = new Set<string>()
      for (const path of Object.keys(files))
        for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) folders.add(path.slice(0, at))
      return json({
        sha: tree,
        tree: [
          ...[...folders].map((path) => ({ path, mode: "040000", type: "tree" })),
          ...Object.entries(files).map(([path, data]) => ({
            path,
            mode: "100644",
            type: "blob",
            size: typeof data === "string" ? encoder.encode(data).byteLength : data.byteLength,
          })),
          ...(repository.extra ?? []),
        ],
        truncated: false,
      })
    }
    if (url.startsWith(raw)) {
      const data = files[url.slice(raw.length).split("/").map(decodeURIComponent).join("/")]
      if (data !== undefined)
        return new Response(typeof data === "string" ? data : new Blob([data as Uint8Array<ArrayBuffer>]), {
          headers: CORS,
        })
    }
    return json({ message: "Not Found" }, 404)
  }
  return { answer, asked }
}

/** GitHub's answer once the hour's 60 requests are spent, until `reset`. */
export const rateLimited = (reset: Date): Response =>
  new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
    status: 403,
    headers: { ...CORS, "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(reset.getTime() / 1000)) },
  })
