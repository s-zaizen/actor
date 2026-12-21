// Puts the film's page together from what `shoot.ts` took:  node build.mjs <snaps-dir> <out.html>
// The page's own stylesheet is fitted to a stage of 1600 by 900 that stands inside another page: what asked the
// window for its size is told the stage's, and the states a pointer or the keyboard gives are also given by a class.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, out] = process.argv.slice(2)
const WIDTH = 1600, HEIGHT = 900

let css = readFileSync(join(dir, 'app.css'), 'utf8')
// The fonts come from Google Fonts under their plain names; the page's own files are not at hand here.
css = css.replace(/@font-face\s*\{[^}]*\}/g, '').replaceAll('Geist Variable', 'Geist').replaceAll('Azeret Mono Variable', 'Azeret Mono')
css = css
  .replace(/@media \(width>=([\d.]+)rem\)/g, (_, rem) => (rem * 16 <= WIDTH ? '@media all' : '@media not all'))
  .replace(/@media \(max-width:\s*([\d.]+)px\)/g, (_, px) => (WIDTH <= px ? '@media all' : '@media not all'))
  .replace(/@media \(hover:hover\)/g, '@media all')
  .replace(/@media \(hover:none\) and \(pointer:coarse\)/g, '@media not all')
  .replace(/@media \(pointer:coarse\)/g, '@media not all')
  .replace(/@media \(prefers-reduced-motion:no-preference\)/g, '@media all')
  .replace(/@media \(prefers-reduced-motion(:reduce)?\)/g, '@media not all')
  .replace(/(?<![\w.-])([\d.]+)(dvh|svh|lvh|vh)\b/g, (_, n) => `${(n * HEIGHT) / 100}px`)
  .replace(/(?<![\w.-])([\d.]+)(dvw|svw|lvw|vw)\b/g, (_, n) => `${(n * WIDTH) / 100}px`)
  // Not where the words are part of a class's name, which has a backslash before its colon.
  .replace(/(?<!\(hover|\\):hover/g, ':is(:hover,.film-hover)')
  .replace(/(?<!\\):focus-visible/g, ':is(:focus-visible,.film-focus)')
  .replace(/(?<!\\):focus-within/g, ':is(:focus-within,.film-focus-within)')
if (css.includes('</style')) throw new Error('the stylesheet would end its own element')

const snaps = Object.fromEntries(
  readdirSync(dir)
    .filter(name => name.endsWith('.html'))
    .map(name => [name.slice(0, -5), readFileSync(join(dir, name), 'utf8')]),
)
const page = readFileSync(new URL('./film.html', import.meta.url), 'utf8')
  .replace('/*APP_CSS*/', () => css)
  .replace('/*SNAPS*/', () => JSON.stringify(snaps).replace(/</g, '\\u003c'))
writeFileSync(out, page)
console.log(`${out}: ${(page.length / 1e6).toFixed(2)} MB, ${Object.keys(snaps).length} moments of the page`)
