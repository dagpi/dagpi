import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createApp, IMAGE_ALIASES, RETIRED } from '../api/routes.js'
import { createSource, parseQuery, smaller } from '../api/source.js'
import { createFilter } from '../api/blocked.js'
import { createData, DATA } from '../api/data.js'
import { createStats } from '../api/stats.js'
import { clientKey } from '../api/respond.js'

const here = path => new URL(path, import.meta.url)
const load = path => JSON.parse(readFileSync(here(path), 'utf8'))
const limits = load('../content/limits.json')
const blocked = load('../api/blocked.json')

const P = 'https://cdn.discordapp.com/embed/avatars/0.png'
const API = 'https://api.dagpi.xyz'
const ATT = 'https://cdn.discordapp.com/attachments/1/2/'

// ---- fake world ----

class EngineError extends Error {
  constructor(status, message, { loc = [], type = 'value_error' } = {}) {
    super(message)
    Object.assign(this, { status, loc, type })
  }
}

const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...Array(80).fill(1)])
const GIF = Uint8Array.from([71, 73, 70, 56, 57, 97, ...Array(80).fill(2)])

const sniff = b => {
  const s = String.fromCharCode(...b.subarray(0, 12))
  if (s.startsWith('\x89PNG')) return 'png'
  if (s.startsWith('GIF8')) return 'gif'
  if (s.startsWith('\xff\xd8')) return 'jpeg'
  if (s.startsWith('RIFF')) return 'webp'
  return s.trim().startsWith('<') ? 'html' : null
}

const probe = b => {
  const type = sniff(b), v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return type === 'png' && b[16] === 0 ? { type, w: v.getUint32(16), h: v.getUint32(20) } : { type, w: 0, h: 0 }
}

const text = (name, more) => ({ name, type: 'text', max: 200, ...more })
const still = { api: 512, web: 512 }
const moving = { size: { api: 256, web: 256 }, frames: { api: 10, web: 16 } }
const fakeEffects = () => new Map(Object.entries({
  pixel: { title: 'Pixelate', group: 'filter', input: 'whole', size: still, params: [{ name: 'pixels', type: 'int', min: 2, max: 64 }] },
  ascii: { title: 'ASCII', group: 'filter', input: 'whole', size: still },
  charcoal: { title: 'Charcoal', group: 'filter', size: still },
  album: { title: 'Album', group: 'overlay', size: still, params: [text('text')] },
  glitchstatic: { title: 'Static Glitch', group: 'filter', size: still },
  mosiac: { title: 'Mosaic', group: 'filter', size: still },
  captcha: { title: 'Captcha Grid', group: 'overlay', size: still, params: [text('text', { required: true })] },
  modernmeme: { title: 'Caption Meme', group: 'text', input: 'whole', size: still, params: [text('text', { required: true })] },
  dissolve: { title: 'Dissolve', group: 'motion', ...moving, params: [{ name: 'transparent', type: 'bool' }, { name: 'dark', type: 'bool' }] },
  petpet: { title: 'PetPet', group: 'motion', people: 1, optional: 0, ...moving },
  slap: { title: 'Slap', group: 'people', people: 2, ...moving },
  bonk: { title: 'Bonk', group: 'people', people: 1, optional: 1, ...moving },
}).map(([name, e]) => [name, { name, params: [], ...e }]))

function fakeParse(effect, raw) {
  const p = {}
  for (const d of effect.params) {
    if (raw[d.name] == null) {
      if (d.required) throw new EngineError(422, `Field required: ${d.name}`, { loc: ['query', d.name], type: 'value_error.missing' })
      continue
    }
    if (d.type === 'bool' && !['true', 'false'].includes(raw[d.name])) throw new EngineError(422, 'not a boolean', { loc: ['query', d.name] })
    p[d.name] = raw[d.name]
  }
  if (raw.size) {
    p.size = +raw.size
    if (!(p.size >= limits.sizeMin && p.size <= limits.sizeMax)) throw new EngineError(422, 'size is out of range', { loc: ['size'] })
  }
  return p
}

function fakeCache() {
  const kept = new Map()
  return {
    kept,
    match: async k => kept.get(k.url)?.clone(),
    put: async (k, r) => void kept.set(k.url, r),
  }
}

const allow = () => ({ limit: async () => ({ success: true }) })

const DATA_FILES = {
  wtp: [{ Data: { name: 'Otter', Type: ['Mammal'], abilities: ['swims'], ascii: '#', height: 60, weight: 9, id: 7, link: 'https://en.wikipedia.org/wiki/Otter' }, question: 'wtp/a1.png', answer: 'wtp/b2.png' }],
  flag: [{ Data: { name: { common: 'Aland' }, area: null, capital: null, ccn3: null, currency: ['EUR'], callingCode: ['358'], denonym: null }, flag: 'flags/ax.png' }],
  fact: [{ fact: 'One.', source: 'https://www.wikidata.org/wiki/Q1' }],
  joke: [{ id: '17', joke: 'Two.' }],
  roast: ['Three.'],
  yomama: ['Four.'],
  pickupline: [{ category: 'nerdy', joke: 'Five.' }],
  '8ball': ['Six.'],
  captcha: ['Ab3k9'],
  typeracer: ['Seven words.'],
}

function world({ answers = {}, files = DATA_FILES, ...over } = {}) {
  const w = { calls: [], reads: [], runs: [], logs: [], pending: [], clock: 1767000000000, cache: fakeCache() }
  const fetch = async (url, init) => {
    w.calls.push(url)
    w.init = init
    const a = answers[url] ?? answers['*']
    if (typeof a === 'function') return a(init)
    return a ? a.clone() : new Response(PNG, { headers: { 'content-type': 'image/png' } })
  }
  const engine = {
    effects: fakeEffects(),
    parse: fakeParse,
    sniff,
    probe: () => ({ type: 'png', w: 256, h: 128 }),
    read: async (u8, env, o) => (w.reads.push(o), { w: 1, h: 1, frames: [u8], delays: [100] }),
    run: async (names, clips, raw, env, o) => {
      w.runs.push({ names, clips, raw, o })
      const gif = raw.format ? raw.format === 'gif' : !!engine.effects.get(names[0]).frames
      return { bytes: gif ? GIF : PNG, type: gif ? 'image/gif' : 'image/png', w: 1, h: 1, frames: 1 }
    },
    EngineError,
    ...over.engine,
  }
  w.app = createApp({
    codec: {}, dataFiles: files, limits: { ...limits, ...over.limits }, blocked: over.blocked || blocked, fetch, engine,
    cache: () => w.cache, now: () => w.clock, sleep: async () => {}, random: () => 0, log: (...a) => w.logs.push(a.join(' ')),
  })
  w.env = { CDN: 'cdn.dagpi.xyz', LIMIT: allow(), LIMIT_PROXY: allow(), ...over.env }
  const ctx = { waitUntil: p => w.pending.push(p) }
  w.get = async (path, init = {}) => {
    const request = new Request(API + path, init)
    if (init.cf) Object.defineProperty(request, 'cf', { value: init.cf })
    const res = await w.app.handle(request, w.env, ctx)
    await Promise.all(w.pending)
    return res
  }
  w.hour = () => w.app.scheduled(w.env, ctx)
  return w
}

const triple = async (res, status) => {
  assert.equal(res.status, status)
  assert.equal(res.headers.get('content-type'), 'application/json')
  const body = await res.json()
  assert.equal(typeof body.message, 'string')
  assert.equal(body.error, body.message)
  assert.ok(Array.isArray(body.detail) && body.detail.length)
  for (const d of body.detail) {
    assert.ok(d.loc.length >= 2 && d.loc.every(x => typeof x === 'string'))
    assert.equal(typeof d.msg, 'string')
    assert.equal(typeof d.type, 'string')
  }
  return body
}

// ---- UYUM 5: what old clients need ----

test('5.1 path works with and without the closing slash, no redirect', async () => {
  const w = world()
  for (const path of ['/image/ascii/', '/image/ascii']) assert.equal((await w.get(`${path}?url=${P}`)).status, 200)
})

test('5.2 picture type is exactly image/png or image/gif', async () => {
  const w = world()
  assert.equal((await w.get(`/image/pixel/?url=${P}`)).headers.get('content-type'), 'image/png')
  assert.equal((await w.get(`/image/petpet/?url=${P}`)).headers.get('content-type'), 'image/gif')
  const apng = world({ engine: { run: async () => ({ bytes: PNG, type: 'image/apng' }) } })
  assert.equal((await apng.get(`/image/petpet/?url=${P}&format=apng`)).headers.get('content-type'), 'image/png')
})

test('5.3 JSON type is exactly application/json', async () => {
  const w = world()
  assert.equal((await w.get('/data/fact')).headers.get('content-type'), 'application/json')
})

test('5.4 X-Process-Time is seconds with six decimals, long enough for dagpirs', async () => {
  const w = world()
  assert.match((await w.get(`/image/pixel/?url=${P}`)).headers.get('x-process-time'), /^\d+\.\d{6}$/)
  const slow = world({ answers: { '*': () => { slow.clock += 12.345; return new Response(PNG) } } })
  assert.equal((await slow.get(`/image/pixel/?url=${P}`)).headers.get('x-process-time'), '0.012345')
})

test('5.5 Content-Length equals the body, also from the cache', async () => {
  const w = world()
  for (const state of ['MISS', 'HIT']) {
    const res = await w.get(`/image/petpet/?url=${P}`)
    assert.equal(res.headers.get('x-cache'), state)
    assert.equal(+res.headers.get('content-length'), (await res.arrayBuffer()).byteLength)
  }
  assert.equal(w.runs.length, 1)
})

test('5.6 rate headers are whole numbers on every reply, reset in seconds', async () => {
  const w = world()
  for (const path of [`/image/pixel/?url=${P}`, '/data/fact', '/image/', '/nothing', '/image/pixel/', '/']) {
    const h = (await w.get(path)).headers
    for (const n of ['limit', 'remaining', 'reset']) assert.match(h.get('x-ratelimit-' + n), /^\d+$/, path + n)
    assert.equal(h.get('x-ratelimit-reset').length, 10)
  }
})

test('5.7 the 429 carries X-RateLimit-Left and Retry-After', async () => {
  const w = world({ env: { LIMIT: { limit: async () => ({ success: false }) } } })
  const res = await w.get(`/image/pixel/?url=${P}`)
  assert.equal(res.headers.get('x-ratelimit-left'), '0')
  assert.equal(res.headers.get('x-ratelimit-limit'), String(limits.rate))
  assert.match(res.headers.get('retry-after'), /^\d+$/)
  await triple(res, 429)
  assert.equal(w.calls.length, 0)
})

test('5.8 misspelled names from the wrappers work', async () => {
  const w = world()
  assert.equal((await w.get('/data/pickuline')).status, 200)
  for (const n of Object.keys(IMAGE_ALIASES)) assert.equal((await w.get(`/image/${n}/?url=${P}`)).status, 200, n)
  assert.deepEqual(w.runs.map(r => r.names[0]).sort(), Object.values(IMAGE_ALIASES).sort())
})

test('5.9 ping', async () => {
  const res = await world().get('/image/')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/json')
  assert.equal(typeof (await res.json()).message, 'string')
})

test('5.10 any token, Bearer or none gives the same 200', async () => {
  const w = world()
  for (const headers of [{}, { Authorization: 'x'.repeat(64) }, { Authorization: 'Bearer x' }]) {
    assert.equal((await w.get(`/image/pixel/?url=${P}`, { headers })).status, 200)
    assert.equal((await w.get('/data/fact', { headers })).status, 200)
  }
})

test('5.11 error codes and bodies', async () => {
  const w = world()
  const none = await triple(await w.get('/image/pixel/'), 422)
  assert.deepEqual(none, {
    message: 'Field required: url', error: 'Field required: url',
    detail: [{ loc: ['query', 'url'], msg: 'field required', type: 'value_error.missing' }],
  })
  assert.match((await triple(await w.get('/image/pixel/?url=abc'), 400)).message, /^Your ImageUrl is badly framed/)
  await triple(await w.get(`/image/yok/?url=${P}`), 404)
  const page = world({ answers: { '*': new Response('<html>' + 'x'.repeat(100), { headers: { 'content-type': 'image/png' } }) } })
  await triple(await page.get(`/image/pixel/?url=${P}`), 415)
  const big = world({ answers: { '*': new Response(PNG, { headers: { 'content-length': '3000000' } }) } })
  await triple(await big.get(`/image/pixel/?url=${P}`), 413)
})

test('5.12 unencoded Discord address keeps its signature', async () => {
  const w = world()
  const res = await w.get(`/image/modernmeme/?url=${ATT}a.png?ex=1&is=2&hm=3&text=hi`)
  assert.equal(res.status, 200)
  const u = new URL(w.calls[0])
  assert.deepEqual(['ex', 'is', 'hm'].map(k => u.searchParams.get(k)), ['1', '2', '3'])
  assert.equal(w.runs[0].raw.text, 'hi')
  assert.ok(parseQuery(`url=${ATT}a.png?ex=1&is=2&hm=3&text=hi`).url.endsWith('hm=3'))
})

test('5.13 two unencoded addresses are told apart', async () => {
  const w = world()
  const res = await w.get(`/image/slap/?url=${ATT}a.png?ex=1&is=2&hm=3&url2=${ATT}b.png?ex=4&is=5&hm=6`)
  assert.equal(res.status, 200)
  const got = w.calls.map(c => new URL(c)).map(u => [u.pathname.at(-5), ...['ex', 'is', 'hm'].map(k => u.searchParams.get(k))].join(''))
  assert.deepEqual(got, ['a123', 'b456'])
  assert.equal(w.runs[0].clips.length, 2)
})

test('5.14 missing equals sign', async () => {
  const w = world()
  assert.equal((await w.get(`/image/captcha/?url${P}&text=hi`)).status, 200)
  assert.equal(w.runs[0].raw.text, 'hi')
})

test('5.15 dark in every spelling', async () => {
  const w = world()
  for (const v of ['True', 'true', 'False', 'false']) {
    assert.equal((await w.get(`/image/dissolve/?url=${P}&dark=${v}`)).status, 200)
    assert.equal((await w.get(`/image/pixel/?url=${P}&dark=${v}`)).status, 200)
  }
})

test('5.16 doubled fields', async () => {
  const w = world()
  const yo = await (await w.get('/data/yomama')).json()
  assert.ok(yo.joke && yo.joke === yo.description)
  assert.match((await (await w.get('/data/joke')).json()).id, /^\d+$/)
})

test('5.17 the client name changes nothing', async () => {
  const w = world()
  for (const ua of ['Python/3.13 aiohttp/3.14', 'Go-http-client/2.0', 'dagpi.js', 'dagpi.rs v0.1.3', '']) {
    const res = await w.get(`/image/pixel/?url=${P}`, { headers: { 'User-Agent': ua } })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-ratelimit-limit'), String(limits.rate))
  }
})

// ---- UYUM 7: retired endpoints ----

for (const name of Object.keys(RETIRED)) {
  test(`7 retired /${name}`, async () => {
    const w = world()
    for (const path of [`/${name}/?url=${P}`, `/${name}`]) {
      const body = await triple(await w.get(path), 422)
      assert.match(body.alternative, /^\/(image|data)\//)
    }
  })
}

test('7 every alternative is a real endpoint', () => {
  const registry = here('../engine/effects/registry.js')
  const source = existsSync(registry) ? readFileSync(registry, 'utf8') : null
  for (const [, to] of Object.values(RETIRED)) {
    const [, area, name] = to.split('/')
    if (area === 'data') assert.ok(DATA[name])
    else if (source && source.split('.js').length > 70) assert.ok(source.includes(name), name)
  }
})

// ---- UYUM 4: address repair ----

const repairs = [
  ['single parameter', `url=https://cdn.discordapp.com/avatars/1/a.png?size=1024&text=hi`, 'https://cdn.discordapp.com/avatars/1/a.png?size=1024', '', { text: 'hi' }],
  ['signature alone', `url=${ATT}a.png?ex=1&is=2&hm=3`, `${ATT}a.png?ex=1&is=2&hm=3`, '', {}],
  ['signature and text', `url=${ATT}a.png?ex=1&is=2&hm=3&text=hi`, `${ATT}a.png?ex=1&is=2&hm=3`, '', { text: 'hi' }],
  ['two addresses', `url=${ATT}a.png?ex=1&is=2&hm=3&url2=${ATT}b.png?ex=4&is=5&hm=6`, `${ATT}a.png?ex=1&is=2&hm=3`, `${ATT}b.png?ex=4&is=5&hm=6`, {}],
  ['name cut at a number sign', `url=${P}&username=ada`, P, '', { username: 'ada' }],
  ['ampersand in the text', `url=${P}&text=a&b`, P, '', { text: 'a' }],
  ['missing equals sign', `url${P}&text=hi`, P, '', { text: 'hi' }],
]
for (const [title, query, url, url2, params] of repairs) {
  test('4 ' + title, () => assert.deepEqual(parseQuery(query), { params, url, url2 }))
}

test('4 details of the repair', () => {
  const enc = encodeURIComponent
  assert.deepEqual(parseQuery(`url=${enc(ATT + 'a.png?ex=1&is=2&hm=3')}&size=64&text=a%26b+c`),
    { params: { size: '64', text: 'a&b c' }, url: ATT + 'a.png?ex=1&is=2&hm=3', url2: '' })
  assert.equal(parseQuery(`url=${P}&size=64`).params.size, '64', 'an address without "?" is complete')
  assert.equal(parseQuery(`url=${ATT}a.png?ex=1&is=2&hm=3&format=webp&width=9`).url, `${ATT}a.png?ex=1&is=2&hm=3&format=webp&width=9`)
  assert.equal(parseQuery(`url=${ATT}a.png?size=9&size=64`).params.size, '64', 'a piece the address already has is ours')
  assert.equal(parseQuery(`&&=&url=${P}&=&`).url, P)
  assert.equal(parseQuery(`avatar=${P}`).url, P)
  assert.equal(parseQuery(`image2=${P}`).url2, P)
  assert.equal(parseQuery(`url=${enc(enc(P))}`).url, P)
  assert.equal(parseQuery('url=https://cdn.discordapp.com/attachments/1/2/my+cat%20x.png').url, ATT + 'my%20cat%20x.png')
  assert.equal(parseQuery('text=%E0%A4%A').params.text.length > 0, true, 'broken percent signs do not throw')
  assert.deepEqual(parseQuery('__proto__=1&constructor=2').params, {})
})

// ---- sources ----

const source = (answers = {}, extra = {}) => {
  const calls = []
  const s = createSource({
    limits: { ...limits, ...extra }, sniff, probe, blocked: extra.sources,
    fetch: async (url, init) => {
      calls.push(url)
      const a = answers[url] ?? answers['*']
      return typeof a === 'function' ? a(init) : a?.clone() ?? new Response(PNG)
    },
  })
  return Object.assign(s, { calls })
}
const status = async (p, code) => assert.rejects(p, e => (assert.equal(e.status, code, e.message), true))
const to = (location, code = 302) => new Response(null, { status: code, headers: { location } })

test('only listed hosts, https, no port, login or address tricks', () => {
  const { check } = source()
  for (const ok of [P, 'https://github.com/torvalds.png', 'https://www.gravatar.com/avatar/x', 'https://fastly.picsum.photos/a']) check(ok)
  for (const no of [
    'http://cdn.discordapp.com/a.png', 'https://cdn.discordapp.com:8443/a.png', 'https://a:b@cdn.discordapp.com/a.png',
    'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://2130706433/', 'https://localhost/', 'https://evil.com/cdn.discordapp.com',
    'https://cdn.discordapp.com.evil.com/a.png', 'https://xgravatar.com/a', 'https://github.com/a/b.png', 'https://github.com/login',
    'https://cdn.discordapp.com@evil.com/a.png', 'data:image/png;base64,AA', 'file:///etc/passwd', 'https://cdn.discordapp.com./a.png', 'abc', '',
  ]) assert.throws(() => check(no), e => e.status === 400, no)
})

test('hosts are asked for a small file', () => {
  const small = (a, px = 128) => smaller(a, px).href
  const D = 'https://cdn.discordapp.com'
  const cases = [
    [`${D}/avatars/1/abc.webp?size=1024`, `${D}/avatars/1/abc.png?size=128`],
    [`${D}/avatars/1/abc`, `${D}/avatars/1/abc.png?size=128`],
    [`${D}/avatars/1/a_abc.gif?size=1024`, `${D}/avatars/1/a_abc.gif?size=128`],
    [`${D}/avatars/1/a_abc.webp?animated=true`, `${D}/avatars/1/a_abc.gif?size=128`],
    [`${D}/icons/1/abc.jpg`, `${D}/icons/1/abc.png?size=128`],
    [`${D}/emojis/123.webp?quality=lossless`, `${D}/emojis/123.png?size=128`],
    [`${ATT}a.jpg?ex=1&is=2&hm=3`, `${ATT}a.jpg?ex=1&is=2&hm=3`],
    [`${ATT}a.jpg?ex=1&is=2&hm=3&width=900&height=600`, 'https://media.discordapp.net/attachments/1/2/a.jpg?ex=1&is=2&hm=3&width=192&height=128&format=png'],
    [`${ATT}a.gif?ex=1&is=2&hm=3&width=300&height=300`, 'https://media.discordapp.net/attachments/1/2/a.gif?ex=1&is=2&hm=3&width=128&height=128'],
    ['https://media.discordapp.net/attachments/1/2/a.png?ex=1&width=800&height=400', 'https://media.discordapp.net/attachments/1/2/a.png?ex=1&width=256&height=128&format=png'],
    ['https://github.com/torvalds.png', 'https://github.com/torvalds.png?size=128'],
    ['https://avatars.githubusercontent.com/u/9?v=4&s=460', 'https://avatars.githubusercontent.com/u/9?v=4&s=128'],
    ['https://www.gravatar.com/avatar/x?size=900', 'https://www.gravatar.com/avatar/x?s=128'],
    ['https://pbs.twimg.com/media/X?format=webp&name=orig', 'https://pbs.twimg.com/media/X?format=jpg&name=small'],
    ['https://i.imgur.com/abcdefg.png', 'https://i.imgur.com/abcdefgm.png'],
    ['https://i.imgur.com/abcdefg.gif', 'https://i.imgur.com/abcdefg.gif'],
    ['https://upload.wikimedia.org/wikipedia/commons/a/ab/Cat_1.jpg', 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Cat_1.jpg/250px-Cat_1.jpg'],
    ['https://upload.wikimedia.org/wikipedia/commons/a/ab/F.svg', 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F.svg/250px-F.svg.png'],
    ['https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/C.jpg/1280px-C.jpg', 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/C.jpg/250px-C.jpg'],
    ['https://picsum.photos/id/237/1000/500', 'https://picsum.photos/id/237/256/128.jpg'],
    ['https://picsum.photos/400', 'https://picsum.photos/128/128.jpg'],
  ]
  for (const [from, want] of cases) {
    assert.equal(small(from), want)
    assert.equal(small(want), want, 'twice is the same as once')
  }
  // A moving picture is asked for in its own, smaller size: its frames add up to many times the bytes.
  const wiki = (file, side) => `https://upload.wikimedia.org/wikipedia/commons/${side ? 'thumb/' : ''}2/2c/${file}${side ? `/${side}px-${file}` : ''}`
  for (const [from, want] of [
    [wiki('Earth.gif'), wiki('Earth.gif', 330)],
    [wiki('Earth.gif', 960), wiki('Earth.gif', 330)],
    [wiki('Earth.png'), wiki('Earth.png', 960)],
    [`${D}/avatars/1/a_abc.gif`, `${D}/avatars/1/a_abc.gif?size=256`],
  ]) assert.equal(smaller(from, 512, 1024, 256).href, want)
})

test('an attachment keeps its shape, whatever it is', async () => {
  const A = `${ATT}a.png?ex=1&is=2&hm=3`, media = (w, h, more = '&format=png') => `https://media.discordapp.net/attachments/1/2/a.png?ex=1&is=2&hm=3&width=${w}&height=${h}${more}`
  const png = (w, h, bytes = 90) => {
    const b = new Uint8Array(bytes)
    b.set(PNG)
    new DataView(b.buffer).setUint32(16, w)
    new DataView(b.buffer).setUint32(20, h)
    return b
  }
  const webp = (kind, at) => {
    const b = new Uint8Array(90)
    b.set(new TextEncoder().encode(`RIFF....WEBP${kind}`))
    for (const [k, v] of Object.entries(at)) b[k] = v
    return b
  }
  const asked = async (file, px = 128, headers = {}) => {
    const s = source({ [A]: () => new Response(file, { headers }) })
    const got = await s.load(A, { px })
    return { calls: s.calls, whole: got.length === file.length }
  }
  // Small enough: one request, the file as it is.
  assert.deepEqual(await asked(png(256, 200)), { calls: [A], whole: true })
  // Larger: a small copy in the same shape.
  assert.deepEqual((await asked(png(2000, 500))).calls, [A, media(512, 128)])
  assert.deepEqual((await asked(png(600, 1500), 256)).calls, [A, media(256, 640)])
  assert.deepEqual((await asked(png(200, 1500))).calls, [A, media(128, 960)], 'one side is over the limit')
  assert.deepEqual((await asked(png(200, 200), 128, { 'content-length': '3000000' })).calls, [A, media(128, 128)], 'too many bytes')
  // WebP is never read here, Discord turns it into PNG.
  assert.deepEqual((await asked(webp('VP8X', { 24: 0x57, 25: 2, 27: 0x2b, 28: 1 }))).calls, [A, media(256, 128)])
  assert.deepEqual((await asked(webp('VP8L', { 20: 0x2f, 21: 0x57, 22: 0xc2, 23: 0x4a }))).calls, [A, media(256, 128)])
  assert.deepEqual((await asked(webp('VP8 ', { 26: 0x58, 27: 2, 28: 0x2c, 29: 1 }))).calls, [A, media(256, 128)])
  await status(source({ [A]: new Response('<html>'.padEnd(90)) }).load(A), 415)
})

test('no side longer than the engine takes', () => {
  const small = (a, px) => smaller(a, px, 1024).href
  assert.match(small(`${ATT}a.png?ex=1&width=1170&height=2532`, 512), /width=473&height=1024/)
  assert.match(small(`${ATT}a.png?ex=1&width=1100&height=200`, 256), /width=1024&height=186/)
  assert.equal(small('https://picsum.photos/1200/200', 256), 'https://picsum.photos/1024/171.jpg')
  assert.equal(small(`${ATT}a.png?width=Infinity&height=100`, 256), `${ATT}a.png?width=Infinity&height=100`, 'nonsense counts as not given')
})

test('a blocked place is blocked in every spelling, its neighbours are not', () => {
  const s = source({}, { sources: ['https://cdn.discordapp.com/attachments/9/', 'avatars.githubusercontent.com/u/66'] })
  for (const no of ['https://avatars.githubusercontent.com/u/%366', 'https://avatars.githubusercontent.com/u/66/', 'https://avatars.githubusercontent.com//u/66?v=4',
    'https://cdn.discordapp.com//attachments/9/1/a.png', 'https://media.discordapp.net/attachments/%39/1/a.png', 'https://cdn.discordapp.com/x/%2e%2e/attachments/9/a.png', 'https://cdn.discordapp.com/%zz']) {
    assert.throws(() => s.check(no), /blocked/, no)
  }
  for (const ok of ['https://avatars.githubusercontent.com/u/660', 'https://cdn.discordapp.com/attachments/91/1/a.png']) s.check(ok)
  source().check('https://cdn.discordapp.com/%zz')
})

test('4 half encoded address and a stranger in between', () => {
  const D = `${ATT}a.png?ex=1&is=2&hm=3`
  const half = parseQuery(`url=${ATT}a.png?ex=1%26is=2%26hm=3&size=64&format=png`)
  assert.deepEqual([half.url, half.params], [D, { size: '64', format: 'png' }])
  const stranger = parseQuery(`url=${D}&_=1&size=64`)
  assert.deepEqual([stranger.url, stranger.params], [D, { size: '64' }])
})

test('small repairs', async () => {
  const w = world()
  await triple(await w.get('/image/petpet/github/.png'), 404)
  await w.get('/image/petpet/?github=%20torvalds%20')
  assert.match(w.calls.at(-1), /github\.com\/torvalds\.png/)
  assert.equal((await w.get('/data/fact', { method: 'POST' })).headers.get('allow'), 'GET, HEAD, OPTIONS')
  assert.equal((await w.get(`/image/petpet/?url=${P}`, { method: 'DELETE' })).headers.get('allow'), 'GET, HEAD, POST, OPTIONS')
  assert.equal(clientKey('::ffff:198.51.100.10'), '198.51.100.10')
  await w.get(`/image/captcha/?url=${P}&text=%20%20`).then(r => triple(r, 422))
})

test('a copy on another address names itself, not the public service', async () => {
  const w = world(), at = 'https://my-dagpi.example.com', ctx = { waitUntil() {} }
  const ask = async path => (await w.app.handle(new Request(at + path), w.env, ctx)).text()
  for (const path of ['/', '/image', '/effects', '/openapi.json', '/image/nothing', '/data/nothing']) {
    const said = await ask(path)
    assert.ok(!said.includes('api.dagpi.xyz'), path)
    assert.ok(said.includes(at), path)
  }
  assert.ok((await (await w.get('/effects')).text()).includes('https://api.dagpi.xyz/image/petpet/'))
})

test('a copy without the statistics tables says so', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  for (const table of ['hits', 'days', 'checks', 'summary']) DB.db.exec(`DROP TABLE ${table}`)
  await world({ env: { DB } }).get('/stats').then(r => triple(r, 404))
})

test('one address never fills the cache of another', async () => {
  const w = world(), ctx = { waitUntil: p => w.pending.push(p) }, path = `/image/petpet/?url=${P}`
  const ask = async host => { const r = await w.app.handle(new Request(host + path), w.env, ctx); await Promise.all(w.pending); return r.headers.get('x-cache') }
  assert.deepEqual([await ask('https://img.example.com'), await ask('https://img.example.com'), await ask(API)], ['MISS', 'HIT', 'MISS'])
})

test('redirects are followed by hand and checked at every stop', async () => {
  const A = 'https://avatars.githubusercontent.com/u/1?v=4'
  const ok = source({ 'https://github.com/ada.png?size=512': to(A) })
  await ok.load('https://github.com/ada.png')
  assert.deepEqual(ok.calls, ['https://github.com/ada.png?size=512', A])
  for (const bad of ['http://avatars.githubusercontent.com/u/1', 'https://10.0.0.1/', 'https://evil.com/a.png']) {
    const s = source({ '*': to(bad) })
    await status(s.load(P), 400)
    assert.equal(s.calls.length, 1)
  }
  const loop = source({ '*': to(P) })
  await status(loop.load(P), 400)
  assert.equal(loop.calls.length, limits.redirects + 1)
})

test('the source fetch never uses a shared cache and never follows by itself', async () => {
  const w = world()
  await w.get(`/image/pixel/?url=${P}`, { headers: { Authorization: 'secret', Cookie: 'a=b' } })
  assert.equal(w.init.redirect, 'manual')
  assert.equal(w.init.cache, 'no-store')
  assert.deepEqual(Object.keys(w.init.headers).sort(), ['Accept', 'User-Agent'])
})

test('size is counted while streaming, without trusting the header', async () => {
  let sent = 0
  const endless = () => new Response(new ReadableStream({
    pull(c) {
      sent++
      c.enqueue(sent === 1 ? PNG : new Uint8Array(65536))
    },
  }))
  await status(source({ '*': endless }).load(P), 413)
  assert.ok(sent < 40)
})

test('a wrong file is dropped after its first bytes', async () => {
  let sent = 0
  const page = () => new Response(new ReadableStream({ pull(c) { sent++; c.enqueue(new TextEncoder().encode('<html>'.padEnd(1000))) } }))
  await status(source({ '*': page }).load(P), 415)
  assert.ok(sent < 5)
  await status(source({ '*': new Response(new Uint8Array(0)) }).load(P), 415)
  await status(source({ '*': new Response('RIFF....WEBP'.padEnd(90)) }).load(P), 415)
})

test('slow and broken hosts give 400', async () => {
  const hang = init => new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)))
  const keep = setTimeout(() => {}, 5000)
  await assert.rejects(source({ '*': hang }, { fetchSeconds: 0.05 }).load(P), e => e.status === 400 && /within timeout/.test(e.message))
  clearTimeout(keep)
  await status(source({ '*': () => { throw new TypeError('secret detail') } }).load(P), 400)
  await status(source({ '*': new Response('', { status: 404 }) }).load(P), 400)
  await assert.rejects(source({ '*': new Response('', { status: 404 }) }).load(ATT + 'a.png'), /expire/)
})

test('a refused small form falls back once', async () => {
  const W = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Cat.jpg'
  const wiki = source({ '*': new Response('', { status: 400 }), [W]: new Response(PNG) })
  await wiki.load(W)
  assert.equal(wiki.calls.length, 2)
  const G = 'https://cdn.discordapp.com/avatars/1/abc.gif?size=512'
  const still = source({ [G]: new Response('', { status: 415 }) })
  await still.load(G)
  assert.equal(still.calls[1], 'https://cdn.discordapp.com/avatars/1/abc.png?size=512')
  const gone = source({ '*': new Response('', { status: 404 }) })
  await status(gone.load('https://github.com/ada.png'), 400)
  assert.equal(gone.calls.length, 1)
})

test('blocked source addresses are refused before and after a redirect', async () => {
  const s = source({ '*': to('https://avatars.githubusercontent.com/u/66') }, { sources: ['https://cdn.discordapp.com/attachments/9/', 'avatars.githubusercontent.com/u/66'] })
  assert.throws(() => s.check('https://media.discordapp.net/attachments/9/1/a.png'), /blocked/)
  s.check('https://cdn.discordapp.com/attachments/8/1/a.png')
  await assert.rejects(s.load('https://github.com/ada.png'), /blocked/)
})

// ---- API contract ----

test('extension, short GitHub form and other names for the picture', async () => {
  const w = world()
  for (const path of ['/image/petpet.gif', '/image/petpet.gif/', '/image/petpet.png', '/IMAGE/PetPet', '//image/petpet']) {
    assert.equal((await w.get(`${path}?url=${P}`)).status, 200, path)
  }
  assert.equal(w.runs.find(r => r.raw.format === 'png').names[0], 'petpet')
  for (const path of ['/image/petpet/github/torvalds.gif', '/image/petpet/github/torvalds', '/image/petpet/github/torvalds/', '/image/petpet/?github=torvalds']) {
    assert.equal((await w.get(path)).status, 200, path)
    assert.equal(w.calls.at(-1), 'https://github.com/torvalds.png?size=256')
  }
  for (const k of ['url', 'image', 'avatar']) assert.equal((await w.get(`/image/pixel?${k}=${P}`)).status, 200)
  assert.equal((await w.get(`/image/slap?github=a&github2=b`)).status, 200)
  await triple(await w.get('/image/petpet/?github=../x'), 422)
  await triple(await w.get('/image/petpet.webp?url=' + P), 404)
})

test('/source hands the untouched file to the website and to nobody else', async () => {
  const w = world({ answers: { 'https://i.imgur.com/a.gif': new Response(GIF), 'https://i.imgur.com/b.png': new Response('<html>') } })
  const from = { headers: { origin: 'https://dagpi.xyz' } }
  const res = await w.get('/source?url=https%3A%2F%2Fi.imgur.com%2Fa.gif', from)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/gif')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('access-control-allow-origin'), '*')
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), GIF)
  assert.equal((await w.get('/source?github=torvalds', from)).status, 200)
  assert.equal(w.calls.at(-1), 'https://github.com/torvalds.png?size=512')
  assert.equal(w.runs.length, 0)
  assert.equal(w.cache.kept.size, 0)
  const asked = w.calls.length
  await triple(await w.get(`/source?url=${P}`), 403)
  await triple(await w.get(`/source?url=${P}`, { headers: { origin: 'https://example.com' } }), 403)
  assert.equal(w.calls.length, asked)
  await triple(await w.get('/source', from), 422)
  await triple(await w.get('/source?url=https://example.com/a.png', from), 400)
  await triple(await w.get('/source?url=https%3A%2F%2Fi.imgur.com%2Fb.png', from), 415)
})

test('second person: required, optional, ignored', async () => {
  const w = world()
  const body = await triple(await w.get(`/image/slap/?url=${P}`), 422)
  assert.deepEqual(body.detail[0].loc, ['query', 'url2'])
  for (const [name, clips] of [['bonk', 2], ['petpet', 1]]) {
    await w.get(`/image/${name}/?url=${P}&url2=${P}`)
    assert.equal(w.runs.at(-1).clips.length, clips)
  }
  await w.get(`/image/bonk/?url=${P}`)
  assert.equal(w.runs.at(-1).clips.length, 1)
})

test('the engine gets the agreed options', async () => {
  const w = world()
  await w.get(`/image/petpet/?url=${P}&size=64&junk=1`)
  assert.deepEqual(w.reads[0], { max: 128, maxMoving: 128, maxFrames: limits.inputFrames, limits: { bytes: limits.inputMB * 1048576, side: limits.inputSide } })
  assert.deepEqual(w.runs[0].names, ['petpet'])
  assert.deepEqual(w.runs[0].raw, { size: '64' })
  assert.equal(w.runs[0].o.target, 'api')
  await w.get(`/image/pixel/?url=${P}`)
  assert.deepEqual([w.reads[1].max, w.reads[1].maxMoving], [512, 256], 'whole pictures are read at output size, moving ones smaller')
  await w.get(`/image/pixel/?url=${P}&size=512`)
  assert.deepEqual([w.reads[2].max, w.reads[2].maxMoving, w.reads[2].maxFrames], [512, 512, 12], 'large frames are fewer')
  const D = 'https://cdn.discordapp.com/avatars/1/'
  for (const [path, asked] of [[`pixel/?url=${D}a_1.gif`, 'a_1.gif?size=256'], [`pixel/?url=${D}b.png`, 'b.png?size=512'], [`pixel/?url=${D}a_1.gif&size=300`, 'a_1.gif?size=512'], [`petpet/?url=${D}a_1.gif`, 'a_1.gif?size=256']]) {
    await w.get('/image/' + path)
    assert.equal(w.calls.at(-1), D + asked)
  }
})

test('cache: order and stray parameters share an entry, signatures do not', async () => {
  const w = world()
  const hit = async path => (await w.get(path)).headers.get('x-cache')
  assert.equal(await hit(`/image/album/?url=${P}&text=a&size=64`), 'MISS')
  assert.equal(await hit(`/image/album/?size=64&text=a&url=${encodeURIComponent(P)}&_=9`), 'HIT')
  assert.equal(await hit(`/image/album/?url=${P}&text=b&size=64`), 'MISS')
  assert.equal(await hit(`/image/pixel/?url=${ATT}a.png?ex=1&is=2&hm=3`), 'MISS')
  assert.equal(await hit(`/image/pixel/?url=${ATT}a.png?ex=1&is=2&hm=4`), 'MISS')
  assert.equal(await hit(`/image/pixel/?url=${ATT}a.png`), 'MISS')
  assert.equal([...w.cache.kept.values()][0].headers.get('cache-control'), 'public, max-age=3600')
})

test('errors are never cached', async () => {
  const w = world({ answers: { '*': new Response('', { status: 503 }) } })
  const res = await w.get(`/image/pixel/?url=${P}`)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(w.cache.kept.size, 0)
})

test('common headers, HEAD and OPTIONS', async () => {
  const w = world()
  const h = (await w.get(`/image/pixel/?url=${P}`)).headers
  assert.equal(h.get('access-control-allow-origin'), '*')
  assert.equal(h.get('x-robots-tag'), 'noindex')
  assert.equal(h.get('x-content-type-options'), 'nosniff')
  assert.equal(h.get('cache-control'), 'public, max-age=3600')
  const head = await w.get(`/image/pixel/?url=${P}`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal((await head.arrayBuffer()).byteLength, 0)
  assert.equal(+head.headers.get('content-length'), PNG.length)
  const pre = await w.get('/image/pixel/', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'authorization' } })
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('access-control-allow-headers'), 'authorization')
  await triple(await w.get('/data/fact', { method: 'POST' }), 405)
  assert.equal((await w.get('/data/fact')).headers.get('cache-control'), 'no-store', 'random answers must not repeat')
})

test('POST: raw body, form, limits, never stored', async () => {
  const w = world()
  const post = (path, body, headers) => w.get(path, { method: 'POST', body, headers })
  const raw = await post('/image/petpet/?size=64', PNG, { 'content-type': 'image/png' })
  assert.equal(raw.status, 200)
  assert.equal(raw.headers.get('cache-control'), 'no-store')
  assert.equal(w.calls.length, 0)
  const form = new FormData()
  form.set('image', new Blob([PNG]), 'a.png')
  form.set('image2', new Blob([GIF]), 'b.gif')
  form.set('size', '96')
  assert.equal((await post('/image/slap/', form)).status, 200)
  assert.equal(w.runs.at(-1).clips.length, 2)
  assert.equal(w.runs.at(-1).raw.size, '96')
  const half = new FormData()
  half.set('image', new Blob([PNG]), 'a.png')
  assert.equal((await post(`/image/slap/?url2=${P}`, half)).status, 200)
  assert.equal((await post(`/image/pixel/?url=${P}`)).headers.get('cache-control'), 'no-store')
  assert.equal(w.cache.kept.size, 0)
  await triple(await post('/image/pixel/', new Uint8Array(limits.inputMB * 1048576 + 1)), 413)
  await triple(await post('/image/pixel/', 'hello'), 415)
  await triple(await post('/image/pixel/', 'x', { 'content-type': 'multipart/form-data; boundary=q' }), 422)
  await triple(await post('/image/pixel/'), 422)
  const extra = new FormData()
  extra.set('meta', new Blob(['{"a":1}'], { type: 'application/json' }), 'meta.json')
  extra.set('file', new Blob([PNG]), 'a.png')
  assert.equal((await w.app.handle(new Request(API + '/image/pixel/', { method: 'POST', body: extra }), w.env, { waitUntil() {} })).status, 200, 'other files are left alone')
  const long = new FormData()
  long.set('image', new Blob([PNG]), 'a.png')
  long.set('text', '\u0100'.repeat(5000))
  await triple(await w.app.handle(new Request(API + '/image/captcha/', { method: 'POST', body: long }), w.env, { waitUntil() {} }), 413)
  const heavy = new FormData()
  heavy.set('image', new Blob([PNG, new Uint8Array(limits.inputMB * 1048576)]), 'a.png')
  await triple(await post('/image/pixel/', heavy), 413)
})

test('limits per client and per network', async () => {
  const keys = []
  const spy = name => ({ limit: async ({ key }) => (keys.push(name + key), { success: true }) })
  const w = world({ env: { LIMIT: spy('a:'), LIMIT_PROXY: spy('b:') } })
  const ask = (ip, asn, headers) => w.get('/image/', { headers: { 'cf-connecting-ip': ip, ...headers }, cf: { asn } })
  assert.equal((await ask('1.2.3.4', 1, { 'user-agent': 'github-camo' })).headers.get('x-ratelimit-limit'), '120')
  assert.equal((await ask('1.2.3.5', 36459)).headers.get('x-ratelimit-limit'), '600')
  assert.equal((await ask('1.2.3.6', 396982)).headers.get('x-ratelimit-limit'), '600')
  assert.deepEqual(keys, ['a:1.2.3.4', 'b:1.2.3.5', 'b:1.2.3.6'])
  for (let i = 1; i < 120; i++) await ask('1.2.3.4', 1)
  await triple(await ask('1.2.3.4', 1), 429)
  w.clock += 60000
  assert.equal((await ask('1.2.3.4', 1)).headers.get('x-ratelimit-remaining'), '119')
  const down = world({ env: { LIMIT: { limit: async () => { throw new Error('x') } } } })
  assert.equal((await down.get('/image/')).status, 200)
  assert.equal(clientKey('2001:db8:0:1::5'), clientKey('2001:0db8:0000:0001:ffff::9'))
  assert.notEqual(clientKey('2001:db8:0:1::5'), clientKey('2001:db8:0:2::5'))
})

test('unexpected errors hide their detail, in the reply and in the log', async () => {
  const w = world({ engine: { run: async () => { throw new TypeError('secret ' + P) } } })
  const body = await triple(await w.get(`/image/pixel/?url=${P}`), 500)
  assert.doesNotMatch(JSON.stringify(body), /secret|TypeError|discordapp/)
  assert.equal(w.logs.length, 1)
  assert.doesNotMatch(w.logs[0], /secret|discordapp/)
})

test('engine errors keep their code and point at the right field', async () => {
  const w = world({ engine: { read: async () => { throw new EngineError(413, 'too many pixels') } } })
  assert.deepEqual((await triple(await w.get(`/image/petpet/?url=${P}`), 413)).detail[0].loc, ['query', 'url'])
  const size = await triple(await world().get(`/image/petpet/?url=${P}&size=9999`), 422)
  assert.deepEqual(size.detail[0].loc, ['query', 'size'])
})

test('printed text is checked against the blocked list', async () => {
  const w = world()
  const word = blocked.start[0]
  await triple(await w.get(`/image/modernmeme/?url=${P}&text=${word}`), 422)
  assert.equal(w.calls.length, 0)
  const has = createFilter(blocked)
  const lists = [...blocked.start, ...blocked.whole]
  assert.ok(lists.length >= 25)
  for (const x of [...lists, ...blocked.phrases]) {
    assert.ok(has(x), 'listed')
    assert.ok(has(`Hey ${x.toUpperCase()}!`), 'upper case')
  }
  for (const x of blocked.start) {
    assert.ok(has(x + 's') && has([...x].join(' ')) && has([...x].join('.')), 'spaced')
    assert.ok(has(x.replace(/i/g, '1').replace(/e/g, '3').replace(/a/g, '@').replace(/o/g, '0')), 'digits')
    assert.ok(has(x.replace(/^./, c => c.repeat(4))) && has([...x].join('\u200b')) && has([...x].join('\u0301')), 'stretched')
  }
  for (const x of [
    'Niger and Nigeria', 'niggardly', 'snigger', 'a spicy dish', 'Pakistan', 'Scunthorpe', 'Maine Coon', 'yiddish', 'fagus sylvatica', 'a b c d',
    'hi!!! 100% 1337', 'Привет Ёжик', 'مرحبا بالعالم 123', '你好世界', 'Türkiye ırmak', 'Hello <:cat:123456789012345678>', '', '14:88 pm not',
  ].slice(0, -1)) assert.ok(!has(x), x)
})

test('data endpoints: fields and types', async () => {
  const w = world()
  const get = async n => (await w.get('/data/' + n)).json()
  const wtp = await get('wtp')
  assert.deepEqual(Object.keys(wtp).sort(), ['Data', 'answer', 'question'])
  assert.equal(wtp.question, 'https://cdn.dagpi.xyz/wtp/a1.png')
  assert.deepEqual(['id', 'height', 'weight'].map(k => typeof wtp.Data[k]), ['number', 'number', 'number'])
  const flag = await get('flag')
  assert.equal(flag.flag, 'https://cdn.dagpi.xyz/flags/ax.png')
  assert.deepEqual([flag.Data.ccn3, flag.Data.area, flag.Data.denonym], ['', 0, null])
  const captcha = await get('captcha')
  assert.equal(captcha.answer, 'ab3k9')
  assert.match(captcha.image, /^https:\/\/cdn\.dagpi\.xyz\/captcha\/[\da-f]{8}\.png$/)
  assert.deepEqual(await get('roast'), { roast: 'Three.' })
  assert.deepEqual(await get('8ball'), { response: 'Six.' })
  assert.equal((await get('typeracer')).sentence, 'Seven words.')
  assert.equal((await get('pickupline')).category, 'nerdy')
  await triple(await w.get('/data/nothing'), 404)
  await triple(await w.get('/data/toString'), 404)
})

test('real data files, once they exist, give complete answers', t => {
  const names = Object.keys(DATA).filter(n => existsSync(here(`../content/data/${n}.json`)))
  if (!names.length) return t.skip('content is not written yet')
  const files = Object.fromEntries(names.map(n => [n, load(`../content/data/${n}.json`)]))
  let next = 0
  const data = createData(files, 'cdn.dagpi.xyz', () => next)
  const mayBeEmpty = new Set(['denonym', 'ccn3', 'capital', 'subregion', 'nsfw', 'area'])
  for (const n of data.names) {
    for (next = 0; next < 0.9999; next += 0.01) {
      const e = data.pick(n)
      for (const [k, v] of Object.entries({ ...e, ...(e.Data || {}) })) {
        if (n === 'flag' && k !== 'flag' && k !== 'Data' && !['name'].includes(k)) continue
        assert.ok(mayBeEmpty.has(k) || (v !== '' && v != null && !(Array.isArray(v) && !v.length)), `${n}.${k}`)
      }
      assert.ok(!JSON.stringify(e).includes('undefined'), n)
    }
  }
})

test('/, /effects and /openapi.json come from the registry', async () => {
  const w = world()
  assert.equal((await (await w.get('/')).json()).name, 'Dagpi')
  const list = await (await w.get('/effects')).json()
  assert.equal(list.count, fakeEffects().size)
  assert.equal(list.effects.find(e => e.name === 'petpet').animated, true)
  const doc = await (await w.get('/openapi.json')).json()
  assert.equal(doc.openapi, '3.1.0')
  for (const n of fakeEffects().keys()) assert.ok(doc.paths[`/image/${n}/`].get && doc.paths[`/image/${n}/`].post, n)
  for (const n of Object.keys(DATA)) assert.ok(doc.paths[`/data/${n}`].get, n)
  assert.ok(doc.paths['/image/slap/'].get.parameters.some(p => p.name === 'url2'))
  assert.ok(!doc.paths['/image/petpet/'].get.parameters.some(p => p.name === 'url2'))
  const ids = Object.values(doc.paths).flatMap(p => Object.values(p).map(o => o.operationId))
  assert.equal(new Set(ids).size, ids.length)
  JSON.stringify(doc, (k, v) => {
    if (k === '$ref') assert.ok(v.slice(2).split('/').reduce((o, s) => o?.[s], doc), v)
    return v
  })
})

test('emoji pictures come from Discord before the drawing starts, a few per request', async () => {
  const E = 'https://cdn.discordapp.com/emojis/'
  const id = n => String(123456789012345678n + BigInt(n))
  let got
  const w = world({
    answers: { [`${E}${id(1)}.png?size=64`]: new Response('', { status: 404 }) },
    engine: { run: async (n, c, r, env) => { got = [0, 1, 2, 9, 10].map(k => env.emoji(id(k), false)); return { bytes: PNG, type: 'image/png' } } },
  })
  const text = `<a:wave:${id(0)}> ` + Array.from({ length: 11 }, (_, k) => `<:e${k}:${id(k + 1)}>`).join(' ') + ` <:again:${id(2)}> <:short:12>`
  assert.equal((await w.get(`/image/modernmeme/?url=${P}&text=${encodeURIComponent(text)}`)).status, 200)
  assert.deepEqual(got.map(b => b && b.length), [PNG.length, null, PNG.length, PNG.length, null])
  const asked = w.calls.filter(u => u.startsWith(E))
  assert.equal(asked.length, 10)
  assert.equal(asked[0], `${E}${id(0)}.gif?size=64`)
  await w.get(`/image/pixel/?url=${P}`)
  assert.equal(w.calls.filter(u => u.startsWith(E)).length, 10, 'an effect without text asks for none')
})

test('assets come from the program first, then from the binding, once', async () => {
  let asked = 0
  const w = world({
    env: { ASSETS: { fetch: async r => (asked++, r.url.endsWith('/flags/us.png') ? new Response(PNG) : new Response('', { status: 404 })) } },
    engine: { run: async (n, c, r, env) => {
      assert.equal((await env.asset('flags/us.png')).length, PNG.length)
      await env.asset('flags/us.png')
      assert.equal(await env.asset('flags/zz.png'), null)
      return { bytes: PNG, type: 'image/png' }
    } },
  })
  assert.equal((await w.get(`/image/pixel/?url=${P}`)).status, 200)
  assert.equal(asked, 2)
})

// ---- statistics ----

// node:sqlite runs the real SQL, so the fake D1 cannot hide a broken statement.
test('a file that does not exist is asked for once', async () => {
  const asked = []
  const w = world({
    env: { ASSETS: { fetch: async r => (asked.push(new URL(r.url).pathname), await null, r.url.endsWith('/there.bin') ? new Response(PNG) : new Response('', { status: r.url.endsWith('/broken.bin') ? 500 : 404 })) } },
    engine: { run: async (n, c, raw, env) => {
      const all = await Promise.all(['there.bin', 'gone.bin', 'gone.bin', 'there.bin', 'broken.bin'].map(x => env.asset(x)))
      assert.deepEqual(all.map(x => x && x.length), [PNG.length, null, null, PNG.length, null])
      return { bytes: PNG, type: 'image/png' }
    } },
  })
  for (const n of [1, 2]) assert.equal((await w.get(`/image/pixel/?url=${P}&pixels=${n + 2}`)).status, 200)
  assert.deepEqual(asked, ['/there.bin', '/gone.bin', '/broken.bin', '/broken.bin'])
})

test('a Durable Object draws, and the Worker itself when that fails', async () => {
  const P2 = 'https://i.imgur.com/b.png'
  const seen = []
  let answer = async job => ({ bytes: GIF, type: 'image/gif', job })
  const w = world({ engine: { run: async () => { seen.push('here'); return { bytes: PNG, type: 'image/png' } } } })
  const Studio = { idFromName: n => n, get: id => ({ paint: async job => (seen.push([id, job.name, job.px, job.pictures.length]), answer(job)) }) }
  const ask = async (path, cf) => {
    const request = new Request(API + path)
    if (cf) Object.defineProperty(request, 'cf', { value: cf })
    const r = await w.app.handle(request, w.env, { waitUntil: p => w.pending.push(p), exports: { Studio } })
    await Promise.all(w.pending)
    return r
  }
  const first = await ask(`/image/petpet/?url=${P}`, { colo: 'IST' })
  assert.deepEqual([first.status, first.headers.get('content-type')], [200, 'image/gif'])
  assert.match(seen[0][0], /^IST-[0-3]$/)
  assert.deepEqual(seen[0].slice(1), ['petpet', 256, 1])
  assert.equal((await ask(`/image/petpet/?url=${P}`, { colo: 'IST' })).headers.get('x-cache'), 'HIT')
  assert.equal(seen.length, 1, 'a kept picture asks nobody')

  answer = async () => ({ failure: { status: 413, message: 'too many pixels', loc: [], type: 'value_error.size', slot: 1 } })
  const body = await triple(await ask(`/image/slap/?url=${P}&url2=${P2}`), 413)
  assert.deepEqual([body.message, body.detail[0].loc, body.detail[0].type], ['too many pixels', ['query', 'url2'], 'value_error.size'])
  assert.match(seen.at(-1)[0], /^any-[0-3]$/)

  let broken = true
  answer = async () => { if (broken) { broken = false; throw new Error('Durable Object reset because its code was updated.') } return { bytes: GIF, type: 'image/gif' } }
  const second = await ask(`/image/petpet/?url=${P2}`, { colo: 'IST' })
  assert.deepEqual([second.status, second.headers.get('content-type')], [200, 'image/gif'])
  assert.notEqual(seen.at(-1)[0], seen.at(-2)[0], 'its neighbour takes over')

  answer = async () => { throw new Error('Durable Object is overloaded.') }
  const last = await ask(`/image/pixel/?url=${P}`)
  assert.deepEqual([last.status, last.headers.get('content-type'), seen.at(-1)], [200, 'image/png', 'here'])
  assert.equal(w.logs.length, 3)
})

test('an effect that cuts edges away starts from a larger copy', async () => {
  const w = world({ engine: { effects: new Map([...fakeEffects(), ['emoji', { title: 'Emoji', group: 'size', input: 'whole', size: { api: 128, web: 128 }, reads: 512, params: [] }]]) } })
  for (const name of ['emoji', 'pixel']) assert.equal((await w.get(`/image/${name}/?size=128&url=https://cdn.discordapp.com/avatars/1/a_abc.gif`)).status, 200)
  assert.deepEqual(w.calls, ['256', '128'].map(size => `https://cdn.discordapp.com/avatars/1/a_abc.gif?size=${size}`))
  // The picture is twice as wide as high, and its short side has to fill the square.
  assert.deepEqual(w.reads.map(r => [r.max, r.maxMoving]), [[1024, 512], [128, 128]])
})

test('every picture that a data answer names is there', () => {
  // The captcha and typeracer pictures live on cdn.dagpi.xyz only. Where that folder has been built, all four are checked.
  const all = existsSync(here('../out/cdn/')), folder = here(all ? '../out/cdn/' : '../assets/')
  let seen = 0
  for (const name of all ? ['wtp', 'flag', 'captcha', 'typeracer'] : ['wtp', 'flag']) {
    const file = load(`../content/data/${name}.json`)
    const many = (Array.isArray(file) ? file : Object.values(file).find(Array.isArray)).length
    let i = 0
    const data = createData({ [name]: file }, 'cdn', () => (i + 0.5) / many)
    for (; i < many; i++) {
      const links = Object.values(data.pick(name)).filter(v => typeof v === 'string' && v.startsWith('https://cdn/'))
      assert.ok(links.length, name)
      for (const link of links) assert.ok(existsSync(new URL(link.slice(12), folder)), `${name} ${link}`)
      seen += links.length
    }
  }
  assert.ok(seen > (all ? 700 : 300), String(seen))
})

test('a text that needs more files than one call may read is drawn in several calls', async () => {
  let read = 0, need = 120, calls = 0
  const asked = []
  const ASSETS = { fetch: async request => {
    if (++read > 50) throw new Error('Too many subrequests by single Worker invocation.')
    asked.push(request.url)
    return new Response('x')
  } }
  const run = async (names, clips, raw, env) => {
    // An emoji that does not arrive is left out and must not count as finished.
    await Promise.all(Array.from({ length: need }, async (_, i) => (i % 2 ? env.asset(`${need}/${i}`) : Promise.resolve().then(() => env.asset(`${need}/${i}`)).catch(() => null))))
    return { bytes: PNG, type: 'image/png' }
  }
  const w = world({ env: { ASSETS }, engine: { run } })
  const Studio = { idFromName: n => n, get: () => ({ paint: job => { read = 0; calls++; return w.app.paint(job, w.env) } }) }
  const ask = path => w.app.handle(new Request(API + path), w.env, { waitUntil: p => w.pending.push(p), exports: { Studio } })
  const long = await ask(`/image/pixel/?url=${P}`)
  assert.deepEqual([long.status, long.headers.get('content-type'), calls, asked.length], [200, 'image/png', 3, 120])
  need = 1000
  await triple(await ask(`/image/pixel/?url=${P}&pixels=9`), 422)
  assert.equal(w.logs.length, 0)
})

async function fakeD1(t) {
  const { DatabaseSync } = await import('node:sqlite').catch(() => ({}))
  if (!DatabaseSync) return t.skip('node:sqlite is not available')
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(here('../api/schema.sql'), 'utf8'))
  const d1 = {
    db, batches: 0, down: false,
    prepare: sql => {
      const make = args => ({
        bind: (...a) => make(a),
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => void db.prepare(sql).run(...args),
      })
      return make([])
    },
    async batch(list) {
      if (d1.down) throw new Error('D1 is down')
      d1.batches++
      return Promise.all(list.map(s => s.all()))
    },
  }
  return d1
}

test('counter: one batch, only the agreed columns', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  const w = world({ env: { DB } })
  let release
  const hold = new Promise(r => { release = r })
  const stats = createStats(limits, { now: () => w.clock, sleep: () => hold })
  const waits = []
  const ctx = { waitUntil: p => waits.push(p) }
  for (let i = 0; i < 5; i++) stats.hit(w.env, ctx, { name: 'image/pixel', status: 200, ms: 10 })
  stats.hit(w.env, ctx, { name: 'data/fact', status: 200, ms: 1 })
  stats.hit(w.env, ctx, { name: 'other', status: 500, ms: 0 })
  assert.equal(DB.batches, 0)
  release()
  await Promise.all(waits)
  assert.equal(waits.length, 1)
  assert.equal(DB.batches, 1)
  assert.deepEqual({ ...DB.db.prepare("SELECT * FROM hits WHERE name = 'image/pixel'").get() }, { status: 200, day: '2025-12-29', name: 'image/pixel', count: 5, ms: 50 })
  assert.deepEqual({ ...DB.db.prepare('SELECT * FROM days').get() }, { day: '2025-12-29', requests: 7, images: 5, data: 1, errors: 1, ms: 51 })
})

test('counter: a failed write is kept for the next one', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  const env = { DB }
  const stats = createStats(limits, { sleep: async () => {} })
  DB.down = true
  const waits = []
  stats.hit(env, { waitUntil: p => waits.push(p) }, { name: 'data/fact', status: 200, ms: 1 })
  await Promise.all(waits)
  DB.down = false
  await stats.flush(env)
  assert.equal(DB.db.prepare('SELECT count FROM hits').get().count, 1)
})

test('counter: nothing a client sends reaches the table', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  const w = world({ env: { DB } })
  for (const path of ['/image/SECRETNAME/?url=' + P, '/data/SECRETNAME', '/SECRETNAME', `/image/petpet/github/SECRETNAME`, `/image/album/?url=${P}&text=SECRETNAME`, '/image/hitler/']) {
    await w.get(path, { headers: { 'cf-connecting-ip': '9.9.9.9' } })
  }
  await w.app.stats.flush(w.env)
  const rows = JSON.stringify(DB.db.prepare('SELECT * FROM hits').all())
  assert.doesNotMatch(rows, /secret|9\.9\.9|discordapp/i)
  assert.match(rows, /image\/petpet/)
})

test('/stats: shape, ten effects, five minutes of cache', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  const w = world({ env: { DB } })
  const put = DB.db.prepare('INSERT INTO hits VALUES (?, ?, ?, ?, ?)')
  for (let i = 0; i < 12; i++) put.run(200, '2025-12-28', `image/e${String(i).padStart(2, '0')}`, 100 - i, 5)
  put.run(422, '2025-12-28', 'image/bad', 999, 5)
  put.run(200, '2025-10-01', 'image/old', 999, 5)
  const day = DB.db.prepare('INSERT INTO days VALUES (?, ?, ?, ?, ?, ?)')
  day.run('2025-12-28', 10, 6, 3, 1, 100)
  day.run('2025-12-29', 4, 2, 2, 0, 10)
  day.run('2025-10-01', 999, 999, 0, 0, 0)
  await w.hour()
  const read = async () => (await w.get('/stats')).json()
  const s = await read()
  assert.deepEqual(s.today, { requests: 4, images: 2, data: 2, errors: 0 })
  assert.deepEqual(s.month, { days: 30, requests: 14, images: 8, data: 5, errors: 1 })
  assert.equal(s.daily.length, 2)
  assert.equal(s.top.length, 10)
  assert.deepEqual(s.top[0], { name: 'e00', count: 100 })
  assert.equal(s.check.ok, true)
  assert.deepEqual(s.checks, { total: 1, ok: 1 })
  DB.db.exec("UPDATE days SET images = 50 WHERE day = '2025-12-29'")
  w.clock += 4 * 60000
  assert.equal((await read()).today.images, 2)
  w.clock += 2 * 60000
  assert.ok((await read()).today.images >= 50)
  assert.equal((await w.get('/stats')).headers.get('cache-control'), 'public, max-age=300')
})

test('the hourly check makes a real picture and records failure too', async t => {
  const DB = await fakeD1(t)
  if (!DB) return
  const w = world({ env: { DB } })
  await w.hour()
  assert.equal(w.calls[0], 'https://cdn.discordapp.com/embed/avatars/0.png?size=256')
  assert.equal(w.cache.kept.size, 0)
  const bad = world({ env: { DB }, answers: { '*': new Response('', { status: 503 }) } })
  bad.clock += 3600000
  await bad.hour()
  assert.deepEqual(DB.db.prepare('SELECT ok, status FROM checks ORDER BY at').all().map(r => ({ ...r })), [{ ok: 1, status: 200 }, { ok: 0, status: 400 }])
})

test('public counts match the code', t => {
  assert.equal(limits.dataEndpoints, Object.keys(DATA).length)
  const registry = here('../engine/effects/registry.js')
  if (!existsSync(registry)) return t.skip('registry is not built yet')
  const count = (readFileSync(registry, 'utf8').match(/from\s+['"]\.\//g) || []).length
  if (count < 70) return t.skip(`only ${count} effects so far`)
  assert.equal(limits.effects, count)
})

test('limits.json agrees with the engine', async t => {
  if (!existsSync(here('../engine/core/params.js'))) return t.skip('the engine is not here yet')
  const { common, platforms } = await import('../engine/core/params.js')
  const of = name => common.find(p => p.name === name)
  assert.deepEqual([of('size').min, of('size').max], [limits.sizeMin, limits.sizeMax])
  assert.deepEqual([of('speed').min, of('speed').max], [limits.speedMin, limits.speedMax])
  assert.deepEqual(of('format').choices, limits.formats)
  assert.deepEqual(of('fit').choices, limits.fits)
  assert.deepEqual(Object.keys(platforms), limits.platforms)
})

test('a platform preset decides how large the source is read', async () => {
  const w = world({ engine: { platforms: { 'discord-sticker': { w: 320 } }, parse: (e, raw) => ({ ...raw }) } })
  await w.get(`/image/pixel/?url=${P}&for=discord-sticker`)
  assert.equal(w.reads[0].max, 320)
  assert.equal(w.calls[0], `${P}?size=512`)
})
