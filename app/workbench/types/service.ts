import ts from "typescript"
import type { Files } from "./files.ts"

export interface Problem {
  from: number
  to: number
  severity: "error" | "warning"
  message: string
}

export interface Hover {
  from: number
  to: number
  code: string
  text: string
}

export interface CompletionItem {
  label: string
  type: string
  boost: number
  /** What TypeScript writes in place of the label, and over which text. */
  insert?: { text: string; from: number; to: number }
}

export interface Completions {
  from: number
  items: CompletionItem[]
}

export const LIB_DIR = "/typescript/lib"

// TypeScript exports its matching of `include` and `exclude` but leaves it out of its types.
const { matchFiles } = ts as unknown as {
  matchFiles(
    path: string,
    extensions: readonly string[] | undefined,
    excludes: readonly string[] | undefined,
    includes: readonly string[] | undefined,
    useCaseSensitiveFileNames: boolean,
    currentDirectory: string,
    depth: number | undefined,
    getFileSystemEntries: (path: string) => { files: string[]; directories: string[] },
    realpath: (path: string) => string,
  ): string[]
}

// vue-tsc reads a `.vue` file and TypeScript cannot, so an import of one is `any` here and not an error.
const VUE_PATH = `${LIB_DIR}/vue.d.ts`
const VUE_MODULES = 'declare module "*.vue"'

/** "Cannot read file" for a path in `extends`, "File not found" for a package. */
const MISSING_EXTENDS = new Set([5083, 6053])

const JAVASCRIPT = /\.[cm]?jsx?$/

const TYPES = new Map<string, string>([
  [ts.ScriptElementKind.keyword, "keyword"],
  [ts.ScriptElementKind.moduleElement, "namespace"],
  [ts.ScriptElementKind.classElement, "class"],
  [ts.ScriptElementKind.interfaceElement, "interface"],
  [ts.ScriptElementKind.typeElement, "type"],
  [ts.ScriptElementKind.enumElement, "enum"],
  [ts.ScriptElementKind.functionElement, "function"],
  [ts.ScriptElementKind.localFunctionElement, "function"],
  [ts.ScriptElementKind.memberFunctionElement, "method"],
  [ts.ScriptElementKind.memberVariableElement, "property"],
  [ts.ScriptElementKind.memberGetAccessorElement, "property"],
  [ts.ScriptElementKind.memberSetAccessorElement, "property"],
  [ts.ScriptElementKind.constElement, "constant"],
  [ts.ScriptElementKind.string, "text"],
])

interface Side {
  service: ts.LanguageService
  /** A file came or went since the last program, so an import may lead elsewhere. */
  moved: boolean
}

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"))
const words = (parts: readonly ts.SymbolDisplayPart[] | undefined) => ts.displayPartsToString([...(parts ?? [])])

/** TypeScript over the project's files: one language service for each tsconfig a shown file belongs to. */
export class Service {
  readonly #registry = ts.createDocumentRegistry(true)
  readonly #configs = new Map<string, ts.ParsedCommandLine | undefined>()
  readonly #sides = new Map<string, Side>()

  constructor(readonly files: Files) {}

  changed(paths: readonly string[]): void {
    const moved = this.files.changed(paths)
    if (moved) for (const side of this.#sides.values()) side.moved = true
    if (moved || paths.some((path) => path.endsWith(".json"))) this.#configs.clear()
  }

  problems(path: string): Problem[] {
    return this.#ask(path, [], (service) =>
      [...service.getSyntacticDiagnostics(path), ...service.getSemanticDiagnostics(path)].map(
        ({ start = 0, length = 0, category, messageText }) => ({
          from: start,
          to: start + length,
          severity: category === ts.DiagnosticCategory.Error ? "error" : "warning",
          message: ts.flattenDiagnosticMessageText(messageText, "\n"),
        }),
      ),
    )
  }

  hover(path: string, at: number): Hover | undefined {
    return this.#ask(path, undefined, (service) => {
      const info = service.getQuickInfoAtPosition(path, at)
      if (!info?.displayParts?.length) return undefined
      const { start, length } = info.textSpan
      return { from: start, to: start + length, code: words(info.displayParts), text: words(info.documentation) }
    })
  }

  completions(path: string, at: number): Completions | undefined {
    return this.#ask(path, undefined, (service) => {
      const found = service.getCompletionsAtPosition(path, at, {
        includeCompletionsWithInsertText: true,
      })
      if (!found?.entries.length) return undefined
      const word = /[\w$]*$/.exec(this.files.read(path)!.slice(0, at))![0].length
      const span = found.optionalReplacementSpan ?? found.entries[0]!.replacementSpan
      const from = found.isMemberCompletion || !span ? at - word : span.start
      return {
        from,
        items: found.entries.map(({ name, kind, sortText, insertText, replacementSpan }) => ({
          label: name,
          type: TYPES.get(kind) ?? "variable",
          boost: 20 - (Number.parseInt(sortText, 10) || 20),
          ...(insertText !== undefined || (replacementSpan && replacementSpan.start !== from)
            ? {
                insert: {
                  text: insertText ?? name,
                  from: replacementSpan?.start ?? from,
                  to: replacementSpan ? replacementSpan.start + replacementSpan.length : at,
                },
              }
            : {}),
        })),
      }
    })
  }

  /** What a completion is, for the panel beside the list. */
  details(path: string, at: number, name: string): Omit<Hover, "from" | "to"> | undefined {
    return this.#ask(path, undefined, (service) => {
      const entry = service.getCompletionEntryDetails(path, at, name, undefined, undefined, undefined, undefined)
      return entry && { code: words(entry.displayParts), text: words(entry.documentation) }
    })
  }

  #ask<T>(path: string, none: T, work: (service: ts.LanguageService) => T): T {
    const side = this.#sideOf(path)
    if (!side) return none
    const answer = work(side.service)
    side.moved = false
    return answer
  }

  #sideOf(path: string): Side | undefined {
    const config = this.configOf(path)
    if (config === undefined) return undefined
    const allowJs = JAVASCRIPT.test(path)
    const key = `${config} ${allowJs}`
    let side = this.#sides.get(key)
    if (!side) this.#sides.set(key, (side = this.#create(config, allowJs)))
    return side
  }

  /** The nearest `tsconfig.json` above the file that includes it, or the first of its references that does. */
  configOf(path: string): string | undefined {
    const owner = (config: string, seen: Set<string>): string | undefined => {
      if (seen.has(config)) return undefined
      seen.add(config)
      const parsed = this.#parse(config, JAVASCRIPT.test(path))
      if (parsed?.fileNames.includes(path)) return config
      for (const reference of parsed?.projectReferences ?? []) {
        const found = owner(ts.resolveProjectReferencePath(reference), seen)
        if (found !== undefined) return found
      }
      return undefined
    }
    for (let dir = dirname(path); this.files.directoryExists(dir); dir = dirname(dir)) {
      const found = this.files.fileExists(`${dir}/tsconfig.json`) ? owner(`${dir}/tsconfig.json`, new Set()) : undefined
      if (found !== undefined) return found
    }
    return undefined
  }

  /**
   * `allowJs` counts JavaScript files in, which a config without it leaves out. A config whose `extends` is not there is
   * none: an app hamur dev has not run in has no `.hamur/`, and without its options every file would show errors.
   */
  #parse(config: string, allowJs: boolean): ts.ParsedCommandLine | undefined {
    const key = `${config} ${allowJs}`
    if (!this.#configs.has(key)) {
      const parsed = ts.getParsedCommandLineOfConfigFile(config, allowJs ? { allowJs } : {}, {
        ...this.#system(dirname(config)),
        onUnRecoverableConfigFileDiagnostic() {},
      })
      this.#configs.set(key, parsed?.errors.some(({ code }) => MISSING_EXTENDS.has(code)) ? undefined : parsed)
    }
    return this.#configs.get(key)
  }

  #system(currentDirectory: string) {
    const { files } = this
    return {
      useCaseSensitiveFileNames: true,
      getCurrentDirectory: () => currentDirectory,
      readFile: (path: string) => files.read(path),
      fileExists: (path: string) => files.fileExists(path),
      directoryExists: (path: string) => files.directoryExists(path),
      getDirectories: (path: string) => files.entries(path).directories,
      readDirectory: (
        path: string,
        extensions?: readonly string[],
        excludes?: readonly string[],
        includes?: readonly string[],
        depth?: number,
      ) =>
        matchFiles(
          path,
          extensions,
          excludes,
          includes,
          true,
          currentDirectory,
          depth,
          (dir) => files.entries(dir),
          (path) => path,
        ),
    }
  }

  #create(config: string, allowJs: boolean): Side {
    const { files } = this
    const side = { moved: false } as Side
    // TypeScript asks a language service's host this too, but its types name it on other hosts only.
    const host: ts.LanguageServiceHost & { hasInvalidatedResolutions(): boolean } = {
      ...this.#system(dirname(config)),
      useCaseSensitiveFileNames: () => true,
      getProjectVersion: () => String(files.generation),
      getCompilationSettings: () => this.#parse(config, allowJs)?.options ?? {},
      getScriptFileNames: () => [...(this.#parse(config, allowJs)?.fileNames ?? []), VUE_PATH],
      getScriptVersion: (path) => (path === VUE_PATH ? "1" : files.version(path)),
      getScriptSnapshot: (path) => {
        const text = path === VUE_PATH ? VUE_MODULES : files.read(path)
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
      },
      getDefaultLibFileName: (options) => `${LIB_DIR}/${ts.getDefaultLibFileName(options)}`,
      hasInvalidatedResolutions: () => side.moved,
    }
    side.service = ts.createLanguageService(host, this.#registry)
    return side
  }
}
