// Starts the deployed program itself, with the file imports Cloudflare resolves.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const ready = existsSync(new URL('../out/embedded.js', import.meta.url)) && existsSync(new URL('../engine/kernel/kernel.wasm', import.meta.url))

registerHooks({
  resolve: (name, context, next) => name === 'cloudflare:workers' ? { url: name, shortCircuit: true } : next(name, context),
  load(url, context, next) {
    if (url === 'cloudflare:workers') return { format: 'module', shortCircuit: true, source: 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env } }' }
    const kind = /\.(bin|wasm)$/.exec(url)?.[1]
    if (!kind) return next(url, context)
    const made = kind === 'bin' ? 'b.buffer.slice(b.byteOffset, b.byteOffset + b.length)' : 'new WebAssembly.Module(b)'
    return { format: 'module', shortCircuit: true, source: `import { readFileSync } from 'node:fs'; const b = readFileSync(new URL(${JSON.stringify(url)})); export default ${made}` }
  },
})

const PHOTO = readFileSync(new URL('fixtures/avatar-256.jpg', import.meta.url))
// What crosses the border of a Durable Object is copied, and a class instance does not survive it.
const across = v => structuredClone(v)

test('starts and answers, with the picture drawn by the Durable Object', { skip: !ready && 'run api/embed.mjs and build/kernel.mjs first' }, async t => {
  const said = t.mock.method(console, 'error', () => {})
  const { default: worker, Studio } = await import('../api/worker.js')
  const later = [], names = []
  const Studio_ = { idFromName: name => (names.push(name), name), get: () => ({ paint: async job => across(await new Studio({}, {}).paint(across(job))) }) }
  const ctx = { waitUntil: p => later.push(p), exports: { Studio: Studio_ } }
  const ask = (path, init) => worker.fetch(new Request('https://api.dagpi.xyz' + path, init), {}, ctx)
  const data = await ask('/data/flag')
  assert.equal(data.status, 200)
  assert.ok((await data.json()).Data)
  const post = body => ({ method: 'POST', body, headers: { 'content-type': 'image/jpeg' } })
  const made = await ask('/image/petpet/', post(PHOTO))
  assert.equal(made.status, 200)
  assert.equal(Buffer.from(await made.arrayBuffer()).toString('latin1', 0, 4), 'GIF8')
  const broken = await ask('/image/petpet/', post(PHOTO.subarray(0, 300)))
  assert.ok(broken.status >= 400 && broken.status < 500, `status ${broken.status}`)
  assert.deepEqual((await broken.json()).detail[0].loc, ['body', 'image'])
  assert.equal(names.length, 2)
  assert.equal(names[0], names[1])
  // One object draws one picture at a time, and a failed one does not stop the queue.
  const studio = new Studio({}, {}), job = pictures => ({ name: 'petpet', raw: {}, px: 128, moving: 128, pictures })
  const all = await Promise.all([PHOTO, PHOTO.subarray(0, 300), PHOTO].map(p => studio.paint(job([p]))))
  assert.deepEqual(all.map(r => r.type || r.failure.status), ['image/gif', 422, 'image/gif'])
  await Promise.all(later)
  assert.deepEqual(said.mock.calls.map(c => c.arguments.join(' ')), [])
})
