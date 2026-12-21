import { describe, expect, test } from "bun:test"
import { PendingAddress } from "./address.ts"

function at(path: string): PendingAddress {
  const address = new PendingAddress()
  address.ask(path)
  address.reported(path)
  address.loaded()
  return address
}

describe("the preview's pending address", () => {
  test("a reload of the page being left does not replace the path that was asked for, which loads again", () => {
    const address = at("/")
    address.ask("/team")
    expect(address.reported("/")).toBe(false)
    expect(address.loaded()).toEqual({ retry: "/team" })
    expect(address.reported("/")).toBe(false)
    expect(address.reported("/team")).toBe(true)
    expect(address.loaded()).toBeUndefined()
    expect(address.reported("/")).toBe(true)
  })

  test("a redirect back to the page being left loads once more, then the address follows it", () => {
    const address = at("/")
    address.ask("/old")
    expect(address.reported("/")).toBe(false)
    expect(address.loaded()).toEqual({ retry: "/old" })
    expect(address.reported("/")).toBe(false)
    expect(address.loaded()).toEqual({ follow: "/" })
    expect(address.reported("/")).toBe(true)
  })

  test("a redirect to another page and the app's own navigations are followed", () => {
    const address = at("/")
    address.ask("/old")
    expect(address.reported("/new")).toBe(true)
    expect(address.loaded()).toBeUndefined()
    expect(address.reported("/about")).toBe(true)
  })

  test("a page that reports nothing, such as a text file, keeps the path that was asked for", () => {
    const address = at("/")
    address.ask("/robots.txt")
    expect(address.loaded()).toBeUndefined()
    expect(address.reported("/")).toBe(true)
  })
})
