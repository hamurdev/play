/** The npm the runtime runs for `bun install`: the release its own build packs. */
export const NPM = {
  version: "10.9.2",
  tarball: "https://registry.npmjs.org/npm/-/npm-10.9.2.tgz",
  integrity: "sha512-iriPEPIkoMYUy3F6f3wwSZAU93E0Eg6cHwIR6jzzOXWSy+SD/rOODEs74cVONHKSx2obXtuUoyidVEhISrisgQ==",
} as const

/** `[u32le header length][{ version, files: [{ p, o, l }] }][file bytes]`, gzipped: the layout the runtime unpacks. */
export function pack(version: string, files: [path: string, bytes: Uint8Array][]): Uint8Array<ArrayBuffer> {
  let size = 0
  const index = files.map(([p, bytes]) => {
    const entry = { p, o: size, l: bytes.byteLength }
    size += bytes.byteLength
    return entry
  })
  const header = new TextEncoder().encode(JSON.stringify({ version, files: index }))
  const raw = new Uint8Array(4 + header.byteLength + size)
  new DataView(raw.buffer).setUint32(0, header.byteLength, true)
  raw.set(header, 4)
  let at = 4 + header.byteLength
  for (const [, bytes] of files) {
    raw.set(bytes, at)
    at += bytes.byteLength
  }
  return Bun.gzipSync(raw, { level: 9 })
}

/** The version in a pack's header, or `undefined` when it cannot be read. */
export function packVersion(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): string | undefined {
  try {
    const raw = Bun.gunzipSync(bytes)
    const length = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true)
    const header = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + length))) as { version?: unknown }
    return typeof header.version === "string" ? header.version : undefined
  } catch {
    return undefined
  }
}

/** `NPM` from the registry, checked against its integrity, as a pack. */
export async function npmPack(): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(NPM.tarball)
  if (!response.ok) throw new Error(`${NPM.tarball} answered ${response.status}`)
  const tarball = new Uint8Array(await response.arrayBuffer())
  const integrity = `sha512-${new Bun.CryptoHasher("sha512").update(tarball).digest("base64")}`
  if (integrity !== NPM.integrity)
    throw new Error(`${NPM.tarball} has the integrity ${integrity}, not ${NPM.integrity}`)
  const entries = [...(await new Bun.Archive(tarball).files())].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const files: [string, Uint8Array][] = []
  for (const [path, file] of entries) {
    if (!path.startsWith("package/")) throw new Error(`${NPM.tarball} holds ${path} outside package/`)
    files.push([path.slice("package/".length), new Uint8Array(await file.arrayBuffer())])
  }
  return pack(NPM.version, files)
}
