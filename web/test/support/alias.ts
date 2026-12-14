import { existsSync, statSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

/**
 * The page's modules name each other the way the bundler lets them: `@/…` for `src/…`, and without the file's
 * extension. Node, which runs the tests, takes neither, so this tells it where such a name leads. It is loaded
 * before the tests (`--import`, in the `test` script).
 */
const SRC = join(import.meta.dirname, "../../src")

const isFile = (path: string) => existsSync(path) && statSync(path).isFile()

/** The file a name without its extension stands for: the file itself, a folder's `index.ts`, or nothing. */
const fileOf = (path: string) => [path, `${path}.ts`, `${path}.tsx`, join(path, "index.ts")].find(isFile)

registerHooks({
  resolve(specifier, context, nextResolve) {
    const from = context.parentURL?.startsWith("file:") ? dirname(fileURLToPath(context.parentURL)) : undefined
    const path = specifier.startsWith("@/") ? join(SRC, specifier.slice(2)) : from && /^\.{1,2}\//.test(specifier) ? resolve(from, specifier) : undefined
    const file = path && fileOf(path)
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : nextResolve(specifier, context)
  },
})
