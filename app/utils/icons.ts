const svg = (paths: string, size = "size-4") =>
  `<svg class="${size} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`

const FILE = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'
const FOLDER =
  '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>'
const PLUS = '<path d="M12 11v6M9 14h6"/>'

/** The page's few icons, drawn here: no icon package. */
export const icons = {
  chevron: (size?: string) => svg('<path d="m9 6 6 6-6 6"/>', size),
  chevronDown: (size?: string) => svg('<path d="m6 9 6 6 6-6"/>', size),
  check: (size?: string) => svg('<path d="m5 12 5 5 9-10"/>', size),
  file: (size?: string) => svg(FILE, size),
  folder: (size?: string) => svg(FOLDER, size),
  newFile: (size?: string) => svg(FILE + PLUS, size),
  newFolder: (size?: string) => svg(FOLDER + PLUS, size),
  rename: (size?: string) => svg('<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14 8 3 3"/>', size),
  remove: (size?: string) => svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', size),
  close: (size?: string) => svg('<path d="M6 6l12 12M18 6 6 18"/>', size),
  external: (size?: string) =>
    svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', size),
  link: (size?: string) =>
    svg(
      '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
      size,
    ),
  reset: (size?: string) => svg('<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7"/><path d="M4 4v4.7h4.7"/>', size),
  terminal: (size?: string) => svg('<path d="m5 8 4 4-4 4M12 16h7"/>', size),
}
