import i18n from "i18next"

import { en } from "@/locales/en"
import { ja } from "@/locales/ja"

/** The languages the pages are written in, under the names shown for choosing one. */
export const LANGUAGES = { ja: "日本語", en: "English" } as const
export type Language = keyof typeof LANGUAGES

declare module "i18next" {
  interface CustomTypeOptions {
    resources: { translation: typeof ja }
  }
}

const STORED = "actor.language"

/** The language chosen before on this browser, else the browser's own when the pages are written in it. */
function preferred(): Language {
  try {
    const stored = localStorage.getItem(STORED)
    if (stored && stored in LANGUAGES) return stored as Language
  } catch {
    // Without storage the browser's language decides.
  }
  return navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en"
}

void i18n.init({
  lng: preferred(),
  fallbackLng: "en",
  resources: { ja: { translation: ja }, en: { translation: en } },
  interpolation: { escapeValue: false },
  // The resources are in the bundle, so the first render already has them.
  initAsync: false,
})
document.documentElement.lang = i18n.language

/** A text of the pages in the language in use. The app is mounted anew when the language changes, so a plain call during render is enough. */
export const t = i18n.t

export const language = () => i18n.language as Language

export function setLanguage(next: Language): void {
  try {
    localStorage.setItem(STORED, next)
  } catch {
    // The choice then lasts for this visit.
  }
  document.documentElement.lang = next
  void i18n.changeLanguage(next)
}

/** Call `listener` when the language changes; returns how to stop. */
export function onLanguage(listener: () => void): () => void {
  i18n.on("languageChanged", listener)
  return () => i18n.off("languageChanged", listener)
}

/**
 * A text that comes with its translations: what the server says (a note in a task's record, an error,
 * a report's heading) and what the definition names (a stage, a section). A plain string is the same
 * in every language. In a text column of the server's database it is the JSON of this.
 */
export type Localized = string | Partial<Record<Language, string>>

/** The text in the language in use, else in any language it has. */
export function localize(text: Localized | null | undefined): string {
  if (text == null) return ""
  if (typeof text === "string") {
    if (!/^\{"(ja|en)":/.test(text)) return text
    try {
      return localize(JSON.parse(text) as Localized)
    } catch {
      return text
    }
  }
  return text[language()] ?? text.en ?? text.ja ?? ""
}
