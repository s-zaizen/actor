import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { en } from "../src/locales/en/index.ts"
import { ja } from "../src/locales/ja/index.ts"

/** Every text of a language under its key, as `t` names it: `common.status.review`. */
function textsOf(tree: object, prefix = ""): Map<string, unknown> {
  const texts = new Map<string, unknown>()
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${name}` : name
    if (value !== null && typeof value === "object") for (const [inner, text] of textsOf(value, key)) texts.set(inner, text)
    else texts.set(key, value)
  }
  return texts
}

const JA = textsOf(ja)
const EN = textsOf(en)

/** The names a text fills in, as `{{name}}`, each once. */
const placeholders = (text: unknown) => [...new Set([...String(text).matchAll(/\{\{([^},]*)/g)].map(match => match[1].trim()))].sort()

const isEmpty = (text: unknown) => typeof text !== "string" || text.trim() === ""

/** The other half of the words around something drawn between them: `….after` for `….before`, and back. */
const otherSide = (key: string) => key.replace(/\.(before|after)$/, (_, side) => (side === "before" ? ".after" : ".before"))

describe("the texts of the pages", () => {
  it("have the same keys in Japanese and in English", () => {
    const lacking = (texts: Map<string, unknown>, other: Map<string, unknown>) => [...other.keys()].filter(key => !texts.has(key))
    assert.deepEqual({ "missing in Japanese": lacking(JA, EN), "missing in English": lacking(EN, JA) }, { "missing in Japanese": [], "missing in English": [] })
  })

  it("fill in the same {{placeholders}} in both languages", () => {
    const differing = [...JA.keys()]
      .filter(key => EN.has(key) && placeholders(JA.get(key)).join() !== placeholders(EN.get(key)).join())
      .map(key => ({ key, ja: placeholders(JA.get(key)), en: placeholders(EN.get(key)) }))
    assert.deepEqual(differing, [])
  })

  it("say something in every text", () => {
    // The words before and after a link or a command drawn between them may leave one side empty, where the
    // language puts what is drawn at that end; never both.
    const empty = (texts: Map<string, unknown>) =>
      [...texts.keys()].filter(key => isEmpty(texts.get(key)) && (otherSide(key) === key || isEmpty(texts.get(otherSide(key)))))
    assert.deepEqual({ "empty in Japanese": empty(JA), "empty in English": empty(EN) }, { "empty in Japanese": [], "empty in English": [] })
  })
})
