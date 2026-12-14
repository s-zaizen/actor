import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { language, localize, onLanguage, setLanguage, t } from "../src/i18n.ts"

describe("localize", () => {
  it("gives a plain text as it is, whatever the language", () => {
    setLanguage("ja")
    assert.equal(localize("npm test exited with 1"), "npm test exited with 1")
  })

  it("gives a text with its translations in the language in use", () => {
    const text = { ja: "止めました。", en: "Stopped." }
    setLanguage("ja")
    assert.equal(localize(text), "止めました。")
    setLanguage("en")
    assert.equal(localize(text), "Stopped.")
  })

  it("reads the JSON of the translations, as a text column of the server's database holds them", () => {
    const column = JSON.stringify({ ja: "失敗", en: "Failed" })
    setLanguage("ja")
    assert.equal(localize(column), "失敗")
    setLanguage("en")
    assert.equal(localize(column), "Failed")
  })

  it("leaves a message that only looks like that JSON as it is", () => {
    setLanguage("en")
    assert.equal(localize('{"ja": broken'), '{"ja": broken')
    assert.equal(localize('{"other":"x"}'), '{"other":"x"}')
  })

  it("gives a text that lacks the language in use in a language it has", () => {
    setLanguage("ja")
    assert.equal(localize({ en: "Only in English" }), "Only in English")
    setLanguage("en")
    assert.equal(localize({ ja: "日本語だけ" }), "日本語だけ")
    assert.equal(localize('{"ja":"日本語だけ"}'), "日本語だけ")
  })

  it("gives an empty text for nothing", () => {
    assert.equal(localize(null), "")
    assert.equal(localize(undefined), "")
    assert.equal(localize({}), "")
  })
})

describe("the language in use", () => {
  it("is the one setLanguage chose, and the pages' texts follow it", () => {
    setLanguage("ja")
    assert.equal(language(), "ja")
    assert.equal(t("common.save"), "保存")
    setLanguage("en")
    assert.equal(language(), "en")
    assert.equal(t("common.save"), "Save")
  })

  it("is kept by the browser for the next visit, and said on the document", () => {
    setLanguage("ja")
    assert.equal(localStorage.getItem("actor.language"), "ja")
    assert.equal(document.documentElement.lang, "ja")
    setLanguage("en")
    assert.equal(localStorage.getItem("actor.language"), "en")
    assert.equal(document.documentElement.lang, "en")
  })

  it("is told to whoever listens for a change, until they stop listening", () => {
    setLanguage("en")
    const heard: string[] = []
    const stop = onLanguage(() => heard.push(language()))
    try {
      setLanguage("ja")
      setLanguage("en")
    } finally {
      stop()
    }
    setLanguage("ja")
    assert.deepEqual(heard, ["ja", "en"])
  })
})
