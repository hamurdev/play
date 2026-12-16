/** A copy of the island's `<template data-template="<name>">` (of `data-kind="<kind>"`): the element it holds, its classes and icons in place. */
export function cloneTemplate<T extends Element = HTMLElement>(
  root: ParentNode & Node,
  name: string,
  kind?: string,
): T {
  const selector = `template[data-template="${name}"]${kind === undefined ? "" : `[data-kind="${kind}"]`}`
  const template = root.querySelector<HTMLTemplateElement>(selector)
  const copy = template && root.ownerDocument!.importNode(template.content, true).firstElementChild
  if (!copy) throw new Error(`The island has no ${selector}.`)
  return copy as T
}

/** Stops the part a press or a key is in (a tree row, a tab) from also taking it as its own. */
export const keepFromPart = (event: Event): void =>
  (event as Event & { preventBaseUIHandler?(): void }).preventBaseUIHandler?.()
