import { expect, test } from "bun:test"
import { joinSnapshot } from "./snapshot.ts"

test("an oversized snapshot streams both files in order and refuses an incomplete pair", async () => {
  const read = async (path: string) => new Response(Uint8Array.of(path.endsWith(".0") ? 255 : 0))
  const path = "/deps/qwik.bin"
  expect(await (await joinSnapshot(path, "GET", read)).bytes()).toEqual(Uint8Array.of(255, 0))
  expect((await joinSnapshot(path, "HEAD", read)).body).toBeNull()
  for (const method of ["HEAD", "GET"]) {
    const missing = await joinSnapshot(path, method, async (file) =>
      file.endsWith(".1") ? new Response(null, { status: 404 }) : read(file),
    )
    expect(missing.status).toBe(404)
  }
})
