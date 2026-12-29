// Prepares the Worker's files: node api/embed.mjs
// out/embedded.js  what must be in the program itself, because start-up may not fetch anything
// out/api/         everything else the engine asks for, served through the ASSETS binding
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const file = path => new URL(path, root)
const LATIN = ['00', '01', '20']

const names = ['art/256.bin', 'art/512.bin']
for (const font of ['meme', 'sans', 'hand', 'mono']) for (const block of LATIN) names.push(`glyphs/${font}/${block}.bin`)
const found = names.filter(n => existsSync(file('assets/' + n)))

rmSync(file('out/api'), { recursive: true, force: true })
mkdirSync(file('out/api'), { recursive: true })
for (const folder of ['art', 'glyphs', 'emoji', 'flags']) {
  if (existsSync(file('assets/' + folder))) cpSync(file('assets/' + folder), file('out/api/' + folder), { recursive: true })
}
writeFileSync(file('out/embedded.js'), [
  ...found.map((n, i) => `import f${i} from '../assets/${n}'`),
  `export default { ${found.map((n, i) => `'${n}': f${i}`).join(', ')} }`,
  '',
].join('\n'))

const size = found.reduce((s, n) => s + statSync(file('assets/' + n)).size, 0)
console.log(`embedded ${found.length} files, ${(size / 1024).toFixed(0)} KB; assets ${readdirSync(file('out/api'), { recursive: true }).length}`)
const lost = names.filter(n => !found.includes(n))
if (lost.length) console.log('missing: ' + lost.join(', '))
