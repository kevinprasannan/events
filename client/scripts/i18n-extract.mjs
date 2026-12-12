// Lists every screen text written as t('literal') / t("literal") / t(`literal`) in client/src (multilingual, 29 Nov 2026) into
// public/i18n-source.json. The build copies it to the API's wwwroot; Admin → Translations reads it to know which texts to translate.
// Runs before every build (package.json "build"). Texts with ${…} are skipped: use t('… {name} …', { name }) instead.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const found = new Set()
// t('text') or t('text', { vars }); not t('key', 'label') (a different helper) and not inside comments.
const re = /(?<![\w.$])t\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1\s*(?:\)|,\s*\{)/g
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(tsx?|jsx?)$/.test(name)) {
      const src = noComments(readFileSync(p, 'utf8'))
      for (const m of src.matchAll(re)) {
        if (m[1] === '`' && m[2].includes('${')) continue
        const text = m[2].replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n')
        if (text.trim()) found.add(text)
      }
    }
  }
}
walk(root)
const list = [...found].sort()
writeFileSync(new URL('../public/i18n-source.json', import.meta.url), JSON.stringify(list, null, 0))
console.log(`i18n: ${list.length} screen texts`)
