// Builds the icon font Planda serves itself: Material Symbols Rounded, with only the
// icons the code uses, at public/fonts/material-symbols-rounded.woff2 (and the list of
// names in public/fonts/icons.txt, which src/icons.test.ts checks the code against;
// scripts/material-symbols.txt is every icon's name, for that test).
//
//   node scripts/icons.mjs
//
// Run it after using an icon that isn't in the font yet (the test says which). It reads
// Google's list of every icon name, finds the ones written in src/ and public/ (any quoted
// word that is an icon's name), and asks Google Fonts for a font with just those.
// Needs a connection; the result is committed, so builds don't.

import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const CODEPOINTS = 'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints'
// The same axes the apps use: optical size, weight, fill and grade.
const FAMILY = 'Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..600,0..1,0'
// Google Fonts answers with woff2 only to a browser it knows.
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

/** Every quoted lowercase word in the code: candidates for icon names. */
export function quotedWords(dirs, exts = /\.(tsx?|astro|mjs|js|css)$/) {
  const out = new Set()
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        if (name !== 'node_modules' && name !== 'fonts') walk(path)
      } else if (exts.test(name)) {
        for (const m of readFileSync(path, 'utf8').matchAll(/['"`]([a-z0-9_]{2,60})['"`]/g)) out.add(m[1])
      }
    }
  }
  for (const d of dirs) walk(d)
  return out
}

async function main() {
  const names = (await (await fetch(CODEPOINTS)).text()).split('\n').map((l) => l.split(' ')[0]).filter(Boolean)
  if (names.length < 1000) throw new Error('Could not read the list of icon names.')
  const known = new Set(names)
  // Every icon's name, for the test that checks the code only uses icons in the font.
  writeFileSync('scripts/material-symbols.txt', `${[...known].sort().join('\n')}\n`)
  const used = [...quotedWords(['src', 'public'])].filter((w) => known.has(w)).sort()
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${FAMILY}&icon_names=${used.join(',')}&display=block`, { headers: { 'User-Agent': UA } })).text()
  const url = css.match(/src: url\((https:[^)]+)\) format\('woff2'\)/)?.[1]
  if (!url) throw new Error(`No font in Google's answer:\n${css.slice(0, 400)}`)
  const font = Buffer.from(await (await fetch(url)).arrayBuffer())
  mkdirSync('public/fonts', { recursive: true })
  writeFileSync('public/fonts/material-symbols-rounded.woff2', font)
  writeFileSync('public/fonts/icons.txt', `${used.join('\n')}\n`)
  console.log(`${used.length} icons, ${Math.round(font.length / 1024)} KB`)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
