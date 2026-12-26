import { isShown } from "./project.ts"

export interface LinkInput {
  framework: string
  version: string
  files: Record<string, string | null>
  open?: string[]
  preview?: string
  app?: string
}

export class LinkError extends Error {
  override name = "LinkError"
}

export const LINK_LIMITS = { paths: 500, bytes: 5 * 1024 * 1024 }

export const LINK_ORIGIN = "https://play.hamur.dev"

const MIB = 1024 * 1024
// A gzip of a few KiB can expand to gigabytes; past this the JSON cannot hold 5 MiB of text.
const MAX_JSON_BYTES = 8 * LINK_LIMITS.bytes

export async function encodeLink(input: LinkInput, origin: string = LINK_ORIGIN): Promise<string> {
  checkFiles(input.files)
  if (input.preview !== undefined) checkPreview(input.preview)
  // `""` is the root app of a workspace, which a link without an app opens.
  if (input.app) checkApp(input.app)
  const sorted = Object.fromEntries(
    Object.keys(input.files)
      .sort()
      .map((path) => [path, input.files[path]!]),
  )
  const json = new TextEncoder().encode(JSON.stringify(sorted))
  const parts = [`v=${encodeValue(input.version)}`, `files=${toBase64Url(await gzip(json))}`]
  if (input.open?.length) parts.push(`open=${input.open.map(encodeValue).join(",")}`)
  if (input.preview !== undefined) parts.push(`preview=${encodeValue(input.preview)}`)
  if (input.app) parts.push(`app=${encodeValue(input.app)}`)
  const url = new URL(origin)
  if (input.framework !== "html" && url.pathname === "/") url.searchParams.set("framework", input.framework)
  return `${url.href}#${parts.join("&")}`
}

export async function decodeLink(href: string): Promise<LinkInput> {
  const url = new URL(href)
  const hash = new Map<string, string>()
  for (const part of url.hash.replace(/^#/, "").split("&")) {
    if (!part) continue
    const at = part.indexOf("=")
    hash.set(at === -1 ? part : part.slice(0, at), at === -1 ? "" : part.slice(at + 1))
  }
  const files = hash.has("files") ? await decodeFiles(hash.get("files")!) : {}
  checkFiles(files)
  const link: LinkInput = {
    framework: url.searchParams.get("framework") ?? "html",
    version: decodeValue(hash.get("v") ?? ""),
    files,
  }
  const open = hash.get("open")
  if (open) link.open = open.split(",").filter(Boolean).map(decodeValue)
  if (hash.has("preview")) {
    link.preview = decodeValue(hash.get("preview")!)
    checkPreview(link.preview)
  }
  if (hash.has("app")) {
    link.app = decodeValue(hash.get("app")!)
    checkApp(link.app)
  }
  return link
}

async function decodeFiles(data: string): Promise<Record<string, string | null>> {
  const bytes = fromBase64Url(data)
  if (!bytes) throw new LinkError("files: not base64url")
  const json = await gunzip(bytes)
  if (!json) throw new LinkError("files: not gzip")
  if (json.byteLength > MAX_JSON_BYTES)
    throw new LinkError(`files: ${json.byteLength} bytes of text, at most ${LINK_LIMITS.bytes / MIB} MiB`)
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json))
  } catch {
    value = undefined
  }
  if (!isFileRecord(value)) throw new LinkError("files: not a JSON object of paths to text or null")
  return value
}

export function isFileRecord(value: unknown): value is Record<string, string | null> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  return Object.values(value).every((text) => text === null || typeof text === "string")
}

/** Refuses more paths or bytes of text than a link carries. */
export function checkLimits(paths: number, bytes: number): void {
  if (paths > LINK_LIMITS.paths) throw new LinkError(`files: ${paths} paths, at most ${LINK_LIMITS.paths}`)
  if (bytes > LINK_LIMITS.bytes)
    throw new LinkError(`files: ${bytes} bytes of text, at most ${LINK_LIMITS.bytes / MIB} MiB`)
}

function checkFiles(files: Record<string, string | null>): void {
  const paths = Object.keys(files)
  const encoder = new TextEncoder()
  let bytes = 0
  for (const text of Object.values(files)) if (text !== null) bytes += encoder.encode(text).byteLength
  checkLimits(paths.length, bytes)
  for (const path of paths) {
    if (!isProjectPath(path)) throw new LinkError(`files: "${path}" is not a path inside the project`)
    if (!isShown(path)) throw new LinkError(`files: "${path}" is generated and not part of a link`)
  }
}

export function isProjectPath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) return false
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..")
}

function checkPreview(preview: string): void {
  if (!preview.startsWith("/")) throw new LinkError(`preview: "${preview}" does not start with "/"`)
}

function checkApp(app: string): void {
  if (!isProjectPath(app)) throw new LinkError(`app: "${app}" is not a path inside the project`)
}

const encodeValue = (value: string): string => encodeURIComponent(value).replaceAll("%2F", "/")

function decodeValue(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
      if (size > MAX_JSON_BYTES) {
        await reader.cancel()
        break
      }
    }
    const out = new Uint8Array(size)
    let at = 0
    for (const chunk of chunks) {
      out.set(chunk, at)
      at += chunk.byteLength
    }
    return out
  } catch {
    return undefined
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

function fromBase64Url(data: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(data) || data.length % 4 === 1) return undefined
  const padded = data.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (data.length % 4)) % 4)
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  } catch {
    return undefined
  }
}
