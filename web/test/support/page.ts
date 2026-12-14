import { existsSync, statSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

/**
 * What Node lacks to load the page's modules in a test. It is loaded before the tests (`--import`, in the `test`
 * script), so a test imports a module of `src` as it is.
 *
 * The modules name each other the way the bundler lets them: `@/…` for `src/…`, and without the file's
 * extension. Node takes neither, so it is told here where such a name leads. A `.tsx` file stays out of reach:
 * Node does not read JSX.
 */
const SRC = join(import.meta.dirname, "../../src")

const isFile = (path: string) => existsSync(path) && statSync(path).isFile()

/** The file a name without its extension stands for: the file itself, a folder's `index.ts`, or nothing. */
const fileOf = (path: string) => [path, `${path}.ts`, join(path, "index.ts")].find(isFile)

registerHooks({
  resolve(specifier, context, nextResolve) {
    const from = context.parentURL?.startsWith("file:") ? dirname(fileURLToPath(context.parentURL)) : undefined
    const path = specifier.startsWith("@/") ? join(SRC, specifier.slice(2)) : from && /^\.{1,2}\//.test(specifier) ? resolve(from, specifier) : undefined
    const file = path && fileOf(path)
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : nextResolve(specifier, context)
  },
})

/**
 * The little of a browser the modules touch as they load: where the language in use is kept and written. A test
 * starts in English whatever the machine's own language is, and chooses another with `setLanguage`.
 */
const stored = new Map<string, string>()
Object.assign(globalThis, {
  document: { documentElement: { lang: "" } },
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
})
stored.set("actor.language", "en")
