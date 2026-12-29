import { ApiError, createLimiter, failure, json, missing, picture, send } from './respond.js'
import { checkType, collect, createSource, parseQuery, tidy } from './source.js'
import { createData } from './data.js'
import { createStats } from './stats.js'
import { createFilter } from './blocked.js'
import { isMoving, openapi } from './openapi.mjs'

// Spellings that published client libraries really send.
export const IMAGE_ALIASES = { carcoal: 'charcoal', allbum: 'album', static_glitch: 'glitchstatic', mosaic: 'mosiac' }
export const DATA_ALIASES = { pickuline: 'pickupline' }

export const RETIRED = {
  'image/hitler': ['It showed a hate symbol.', '/image/trash/'],
  'image/communism': ['It showed a political symbol.', '/image/flag/'],
  'image/obama': ['It showed a real person.', '/image/quote/'],
  'image/whyareyougay': ['It was used to insult people.', '/image/pride/'],
  'image/5g1g': ['Its source picture was not suitable.', '/image/petpet/'],
  'image/elmo': ['It showed a character we have no rights to.', '/image/burn/'],
  'image/tweet': ['It made fake posts.', '/image/quote/'],
  'image/yt': ['It made fake comments.', '/image/quote/'],
  'image/discord': ['It made fake messages.', '/image/quote/'],
  'data/logo': ['It showed company logos.', '/data/flag'],
  'data/logo/easy': ['It showed company logos.', '/data/flag'],
  'data/waifu': ['It served pictures we have no rights to.', '/data/wtp'],
  'data/headline': ['It passed off false headlines as news.', '/data/fact'],
}

const SHARED = ['size', 'speed', 'format', 'for', 'matte', 'fit']
const GITHUB = /^[a-z\d][a-z\d_-]{0,38}$/i
const MAX_EMOJI = 10
const CUSTOM = /<(a?):\w{1,64}:(\d{15,22})>/g
const SAMPLE = 'https://cdn.discordapp.com/embed/avatars/0.png'
const HOUR = 'public, max-age=3600'
// Decoded frames wait in 128 MB of memory: a dozen at 512 pixels, more of them when they are smaller.
const FRAME_ROOM = 12 * 512 * 512
// On the free plan one call may read 50 files. A long Chinese text needs more, so it is drawn in several calls.
const FILES = 45
const CALLS = 8
const BROKEN = 'Something broke on our side. Try again in a minute.'

const MEDIA = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif' }

const wrongName = field => new ApiError(422, 'This is not a GitHub user name. Letters, digits and hyphens only, at most 39.', { loc: ['query', field] })

/**
 * Builds the API around its outside world, so tests can replace every part of it.
 * engine: { effects, platforms, parse, run, read, probe, sniff, EngineError }, codec: { inflate, deflate }
 */
export function createApp({
  engine, codec, embedded = {}, dataFiles = {}, limits, blocked,
  fetch = (...a) => globalThis.fetch(...a), cache = () => globalThis.caches?.default,
  now = Date.now, random = Math.random, sleep, log = console.error,
}) {
  const { effects } = engine
  const limiter = createLimiter(limits, now)
  const stats = createStats(limits, { now, sleep })
  const filter = createFilter(blocked)
  const source = createSource({ limits, blocked: blocked.sources, sniff: engine.sniff, probe: engine.probe, fetch })
  const maxBytes = limits.inputMB * 1024 * 1024
  const HELD = `public, max-age=${limits.cacheMinutes * 60}`
  // null stands for a file that does not exist: most fonts lack most scripts, and every text asks for them.
  const assets = new Map(Object.entries(embedded))
  let data = null

  async function fetchAsset(env, name) {
    const res = await env.ASSETS.fetch(new Request('https://assets.local/' + name, { signal: AbortSignal.timeout(limits.fetchSeconds * 1000) }))
    let bytes = null
    if (res.ok) bytes = new Uint8Array(await res.arrayBuffer())
    else {
      res.body?.cancel().catch(() => {})
      if (res.status !== 404) return null
    }
    // Fonts for large scripts have hundreds of blocks; an isolate must not collect them all.
    if (assets.size > 400) assets.delete([...assets.keys()].find(k => !Object.hasOwn(embedded, k)))
    assets.set(name, bytes)
    return bytes
  }

  function engineEnv(env, emoji = {}) {
    // A promise stays inside its request: the runtime does not let another one wait for it.
    const coming = new Map()
    const inner = {
      short: false,
      arrived: () => Promise.allSettled(coming.values()),
      inflate: codec.inflate,
      deflate: codec.deflate,
      asset(name) {
        if (assets.has(name)) return assets.get(name)
        if (!env.ASSETS) return null
        if (!coming.has(name)) {
          if (coming.size === FILES) {
            inner.short = true
            throw new Error('One call may not read more files')
          }
          coming.set(name, fetchAsset(env, name))
        }
        return coming.get(name)
      },
      emoji: id => emoji[id] || null,
    }
    return inner
  }

  /** The custom Discord emoji in the texts, as { id: bytes }. One that does not arrive is written as its name. */
  async function emojiIn(texts) {
    const found = new Map(texts.flatMap(text => [...text.matchAll(CUSTOM)].map(m => [m[2], m[1] ? 'gif' : 'png'])))
    const loaded = await Promise.all([...found].slice(0, MAX_EMOJI).map(async ([id, type]) => {
      try {
        return [id, await source.load(`https://cdn.discordapp.com/emojis/${id}.${type}`, { px: 64, bytes: 524288, seconds: 3 })]
      } catch {
        return null
      }
    }))
    return Object.fromEntries(loaded.filter(Boolean))
  }

  // Keeps only what the effect understands: stray parameters would split the cache.
  function pickParams(effect, given, format) {
    const raw = {}
    for (const p of effect.params || []) {
      const key = [p.name, ...(p.aliases || [])].find(k => given[k]?.trim())
      if (key) raw[p.name] = p.type === 'bool' ? given[key].trim().toLowerCase() : given[key]
    }
    for (const k of SHARED) if (!(k in raw) && given[k]?.trim()) raw[k] = given[k]
    if (format && !raw.format) raw.format = format
    return raw
  }

  const nameList = effect => [...(effect.params || []).flatMap(p => [p.name, ...(p.aliases || [])]), ...SHARED]

  async function upload(request) {
    const type = request.headers.get('content-type') || ''
    const form = /^multipart\/form-data/i.test(type)
    const loc = ['body', 'image']
    const limit = form ? maxBytes * 2 + 65536 : maxBytes
    if (Number(request.headers.get('content-length')) > limit) {
      request.body?.cancel().catch(() => {})
      throw new ApiError(413, `Image supplied was too large to be processed. The limit is ${limits.inputMB} MB. Send a smaller copy.`, { loc, type: 'value_error.size' })
    }
    if (!request.body) return { params: {} }
    if (!form) {
      const bytes = await collect(request.body, { bytes: maxBytes, loc })
      if (bytes.length) checkType(engine.sniff(bytes), loc)
      return { params: {}, image: bytes.length ? bytes : null }
    }
    const body = await collect(request.body, { bytes: limit, loc })
    let fields
    try {
      fields = await new Response(body, { headers: { 'content-type': type } }).formData()
    } catch {
      throw new ApiError(422, 'The form could not be read. Send it as multipart/form-data.', { loc })
    }
    const out = { params: {} }
    for (const [name, value] of fields) {
      const key = name.toLowerCase()
      if (typeof value === 'string') {
        if (value.length > 4096) throw new ApiError(413, `The field ${key.slice(0, 40)} is too long.`, { loc: ['body', key.slice(0, 40)], type: 'value_error.size' })
        out.params[key] ??= value
      } else if (value.size && /^(image|avatar|picture|photo|file|url)2?$/.test(key)) {
        const slot = key.endsWith('2') ? 'image2' : 'image'
        if (out[slot]) continue
        const at = ['body', slot]
        if (value.size > maxBytes) throw new ApiError(413, `Image supplied was too large to be processed. The limit is ${limits.inputMB} MB. Send a smaller copy.`, { loc: at, type: 'value_error.size' })
        const bytes = new Uint8Array(await value.arrayBuffer())
        checkType(engine.sniff(bytes), at)
        out[slot] = bytes
      }
    }
    return out
  }

  /** Finds where picture `slot` comes from: { bytes } | { address } | null. */
  function origin(slot, q, body) {
    const suffix = slot ? '2' : ''
    if (body['image' + suffix]) return { bytes: body['image' + suffix], loc: ['body', 'image' + suffix] }
    const field = 'url' + suffix
    const url = q[field] || tidy(body.params[field] || body.params['image' + suffix] || body.params['avatar' + suffix] || '')
    if (url) {
      try {
        return { address: source.check(url).href, loc: ['query', field] }
      } catch (e) {
        e.loc = ['query', field]
        throw e
      }
    }
    const user = (q.params['github' + suffix] || body.params['github' + suffix] || '').trim()
    if (!user) return null
    if (!GITHUB.test(user)) throw wrongName('github' + suffix)
    return { address: source.check(`https://github.com/${user}.png`).href, loc: ['query', 'github' + suffix] }
  }

  /**
   * The heavy half of a request: reads, draws and writes. `slot` in an error is the picture at fault.
   * { again: true } asks for another call: the files read so far stay in memory, so that one gets further.
   */
  async function paint(job, env) {
    const inner = engineEnv(env, job.emoji)
    let made = null
    try {
      made = await work(job, inner)
    } catch (e) {
      if (!inner.short) throw e
    }
    if (!inner.short) return made
    await inner.arrived()
    return { again: true }
  }

  async function work({ name, raw, px, moving, pictures }, inner) {
    const effect = effects.get(name)
    const clips = await Promise.all(pictures.map(async (bytes, slot) => {
      try {
        // A square is cut from the middle, so the short side has to cover the frame.
        const head = effect.input === 'whole' && !effect.reads ? null : engine.probe(bytes)
        const long = head?.w > 0 && head.h > 0 ? Math.max(head.w, head.h) / Math.min(head.w, head.h) : 1
        const side = needed => Math.min(limits.inputSide, Math.ceil(needed * long))
        return await engine.read(bytes, inner, {
          max: side(px), maxMoving: side(moving), maxFrames: Math.min(limits.inputFrames, Math.floor(FRAME_ROOM / moving ** 2)),
          limits: { bytes: maxBytes, side: limits.inputSide },
        })
      } catch (e) {
        if (e instanceof engine.EngineError) e.slot = slot
        throw e
      }
    }))
    const { bytes, type } = await engine.run([name], clips, raw, inner, { target: 'api', output: 'file' })
    return { bytes, type }
  }

  // Errors lose their class on the way out of a Durable Object.
  function fault(e) {
    if (e instanceof engine.EngineError) return { status: e.status, message: e.message, loc: e.loc, type: e.type, slot: e.slot }
    report('paint', e)
    return { status: 500, message: BROKEN, loc: ['server', 'error'], type: 'server_error' }
  }

  /**
   * Drawing takes longer than the 10 ms of computing that Cloudflare's free plan grants a request on average,
   * but a Durable Object may compute for 30 seconds. Every place has a few of them, and an effect always
   * goes to the same one, so that its code stays warm. When that one fails its neighbour is asked, and without
   * any the picture is drawn here.
   */
  async function drawn(job, { env, ctx, colo }) {
    const studios = ctx.exports?.Studio
    const number = [...job.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 65521, 7) % limits.studios
    let made = null
    for (let next = 0; studios && !made && next < 2; next++) {
      try {
        const studio = studios.get(studios.idFromName(`${colo || 'any'}-${(number + next) % limits.studios}`))
        for (let call = 0; call < CALLS && (!made || made.again); call++) made = await studio.paint(job)
      } catch (e) {
        made = null
        report('studio', e) // overloaded, or restarted by a deployment
      }
    }
    made ||= await paint(job, env)
    if (made.again) throw new ApiError(422, 'This text has too many different characters for one picture. Send a shorter one.', { loc: ['query', 'text'], type: 'value_error' })
    if (!made.failure) return made
    const { status, message, loc, type, slot } = made.failure
    throw Object.assign(new engine.EngineError(status, message, { loc, type }), { slot })
  }

  async function image(name, { request, env, ctx, search, format, user, fresh }) {
    const effect = effects.get(name)
    const q = parseQuery(search, nameList(effect))
    if (user) q.params.github = user
    const body = request.method === 'POST' ? await upload(request) : { params: {} }
    const raw = pickParams(effect, { ...body.params, ...q.params }, format)

    const people = effect.people || 1
    const from = []
    for (let slot = 0; slot < people + (effect.optional || 0); slot++) {
      const found = origin(slot, q, body)
      if (found) from.push(found)
      else if (slot < people) throw missing(slot ? 'url2' : 'url')
    }

    const p = engine.parse(effect, raw)
    for (const def of effect.params || []) {
      if (def.type === 'text' && p[def.name] && filter(String(p[def.name]))) {
        throw new ApiError(422, `The ${def.name.replaceAll('_', ' ')} contains a word this service does not print.`, { loc: ['query', def.name], type: 'value_error.blocked' })
      }
    }

    const store = request.method !== 'POST' && !fresh ? cache() : null
    // The signature of a Discord attachment stays in the key: without it nobody reads that file from the cache.
    // Two addresses of the same server can share this cache, so the host is part of the key.
    const key = store && new Request(`${new URL(request.url).origin}/cache/1/${name}?${new URLSearchParams([
      ...Object.entries(raw).sort(([a], [b]) => (a < b ? -1 : 1)),
      ...from.map((f, i) => [`from${i}`, f.address]),
    ])}`)
    if (key) {
      const old = await store.match(key).catch(() => null)
      // Read whole: a streamed body would be sent in chunks, without Content-Length.
      if (old) return picture(new Uint8Array(await old.arrayBuffer()), old.headers.get('content-type'), { cache: HELD, headers: { 'X-Cache': 'HIT' } })
    }

    const wanted = Number(p.size) || engine.platforms?.[p.for]?.w
    const px = Math.max(effect.reads || 0, wanted || effect.size?.api || (isMoving(effect) ? limits.sizeMotion : limits.sizeStill))
    // The engine draws moving pictures smaller unless a size is asked for.
    const moving = Math.max(effect.reads ? limits.sizeMotion : 0, wanted || Math.min(px, limits.sizeMotion))
    const words = (effect.params || []).filter(d => d.type === 'text' && p[d.name]).map(d => String(p[d.name]))
    const emoji = emojiIn(words)
    // Old wrappers name the wrong field from loc[1].
    const pictures = await Promise.all(from.map(async f => {
      try {
        return f.bytes || await source.load(f.address, { px, moving })
      } catch (e) {
        if (e instanceof ApiError) e.loc = f.loc
        throw e
      }
    }))
    const made = await drawn({ name, raw, px, moving, pictures, emoji: await emoji }, { env, ctx, colo: request.cf?.colo }).catch(e => {
      if (e.slot >= 0) e.loc = from[e.slot].loc
      throw e
    })
    // APNG has its own media type, but old wrappers accept only these two.
    const type = made.type === 'image/gif' ? 'image/gif' : 'image/png'
    if (!key) return picture(made.bytes, type, { cache: 'no-store' })
    const copy = new Response(made.bytes, { headers: { 'Content-Type': type, 'Content-Length': String(made.bytes.byteLength), 'Cache-Control': HELD } })
    ctx.waitUntil(store.put(key, copy).catch(() => {}))
    return picture(made.bytes, type, { cache: HELD, headers: { 'X-Cache': 'MISS' } })
  }

  /**
   * The untouched picture for the tools on the website, which most hosts do not let a page read.
   * Only the site's own pages may ask, or this would be a free image proxy for everyone.
   */
  async function original({ request, env, search }) {
    if (request.headers.get('origin') !== (env.SITE || 'https://dagpi.xyz')) {
      throw new ApiError(403, 'This address only serves the tools on dagpi.xyz. Ask for an effect instead: https://api.dagpi.xyz/effects',
        { loc: ['header', 'origin'], type: 'value_error.origin' })
    }
    const from = origin(0, parseQuery(search), { params: {} })
    if (!from) throw missing('url')
    try {
      const bytes = await source.load(from.address, { px: limits.sizeMax })
      return picture(bytes, MEDIA[engine.sniff(bytes)], { cache: 'no-store' })
    } catch (e) {
      if (e instanceof ApiError) e.loc = from.loc
      throw e
    }
  }

  const dataFor = env => (data ||= createData(dataFiles, env.CDN || 'cdn.dagpi.xyz', random))

  // A copy of this server names its own address, not the public one.
  const base = request => new URL(request.url).origin

  const list = at => ({
    count: effects.size,
    effects: [...effects].map(([name, e]) => ({
      name,
      title: e.title,
      group: e.group,
      animated: isMoving(e),
      people: e.people || 1,
      optional: e.optional || 0,
      params: (e.params || []).map(({ name, type, min, max, default: value, choices, required }) =>
        ({ name, type, min, max, default: typeof value === 'function' ? undefined : value, choices, required: !!required })),
      url: `${at}/image/${name}/`,
    })),
  })

  /** Turns a path into { name, run }. `name` is what the counter stores, so it comes from a closed set. */
  function route(path) {
    const parts = path.toLowerCase().split('/').filter(Boolean)
    const [area, second, third, fourth] = parts
    const known = { name: 'other' }
    if (!area) {
      return { ...known, run: ({ request }) => json({
        name: 'Dagpi',
        message: 'Picture effects and game data for chat bots. No key needed.',
        docs: 'https://dagpi.xyz/docs',
        effects: `${base(request)}/effects`,
        openapi: `${base(request)}/openapi.json`,
      }, { cache: HOUR }) }
    }
    if (parts.length === 1) {
      if (area === 'image') return { ...known, run: ({ request }) => json({ message: `Dagpi is up. Effects: ${base(request)}/effects` }) }
      if (area === 'data') return { ...known, run: ({ env }) => json({ message: 'Dagpi is up.', endpoints: dataFor(env).names.map(n => `/data/${n}`) }) }
      if (area === 'effects') return { ...known, run: ({ request }) => json(list(base(request)), { cache: HOUR }) }
      if (area === 'source') return { ...known, run: original }
      if (area === 'openapi.json') return { ...known, run: ({ request, env }) => json(openapi({ effects, data: dataFor(env), limits, at: base(request) }), { cache: HOUR }) }
      if (area === 'stats') return { ...known, run: async ({ env }) => json(await stats.summary(env), { cache: `public, max-age=${limits.statsCacheMinutes * 60}` }) }
    }
    if (area === 'data' && parts.length <= 3) {
      const key = parts.slice(1).join('/')
      const name = Object.hasOwn(DATA_ALIASES, key) ? DATA_ALIASES[key] : key
      if (Object.hasOwn(RETIRED, `data/${name}`)) return retired(`data/${name}`)
      return { name: 'data', find: env => dataFor(env).names.includes(name) && { name: `data/${name}`, run: ({ env }) => json(dataFor(env).pick(name)) } }
    }
    if (area === 'image' && (parts.length === 2 || (parts.length === 4 && third === 'github'))) {
      const last = parts.length === 4 ? fourth : second
      const ext = /\.(gif|png)$/.exec(last)?.[1]
      const bare = ext ? last.slice(0, -4) : last
      if (!bare) return null
      const key = parts.length === 4 ? second : bare
      const name = Object.hasOwn(IMAGE_ALIASES, key) ? IMAGE_ALIASES[key] : key
      if (Object.hasOwn(RETIRED, `image/${name}`)) return retired(`image/${name}`)
      if (effects.has(name)) {
        return { name: `image/${name}`, post: true, run: c => image(name, { ...c, format: ext, user: parts.length === 4 ? bare : '' }) }
      }
    }
    return null
  }

  function retired(name) {
    const [why, alternative] = RETIRED[name]
    return {
      name,
      post: true,
      run() {
        throw new ApiError(422, `/${name} is retired. ${why} Try ${alternative} instead.`,
          { loc: ['path', 'name'], type: 'value_error.retired', extra: { alternative } })
      },
    }
  }

  const unknown = (path, at) => new ApiError(404, /^\/+(image|data)\//i.test(path)
    ? `There is no endpoint with this name. All names: ${at}/effects and ${at}/data`
    : 'There is nothing at this address. Start at https://dagpi.xyz/docs',
  { loc: ['path', 'name'], type: 'value_error.unknown' })

  // No message and no address in the log: both can hold what the user sent.
  function report(name, e) {
    log('unexpected', name, e?.name, String(e?.stack || '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 5).join(' '))
  }

  function explain(e, name) {
    if (e instanceof ApiError) return failure(e)
    if (e instanceof engine.EngineError) {
      // Wrappers read loc[1], so the list always has two parts.
      const loc = e.loc?.length > 1 ? e.loc : ['query', e.loc?.[0] || 'url']
      return failure({ status: e.status, message: e.message, loc: loc.map(String), type: e.type || 'value_error' })
    }
    report(name, e)
    return failure(new ApiError(500, BROKEN, { loc: ['server', 'error'], type: 'server_error' }))
  }

  async function handle(request, env, ctx) {
    const start = now()
    const head = request.method === 'HEAD'
    if (request.method === 'OPTIONS') {
      return send({ status: 204, headers: {
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
        'Access-Control-Allow-Headers': request.headers.get('access-control-request-headers') || 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
      } })
    }
    const at = request.url.indexOf('?')
    const path = safePath(at < 0 ? request.url : request.url.slice(0, at))
    let name = 'other'
    let rate
    let reply
    try {
      let found = route(path)
      if (found?.find) found = found.find(env)
      if (found) name = found.name
      rate = await limiter(request, env)
      if (!rate.ok) {
        const wait = Math.max(1, rate.reset - Math.floor(now() / 1000))
        throw Object.assign(new ApiError(429, `You are over the limit of ${rate.limit} requests per minute. Try again in ${wait} seconds.`,
          { loc: ['client', 'rate'], type: 'rate_limit' }), { headers: { 'Retry-After': String(wait) } })
      }
      if (!found) throw unknown(path, base(request))
      if (!(request.method === 'GET' || head || (found.post && request.method === 'POST'))) {
        throw Object.assign(new ApiError(405, found.post ? 'Use GET or POST here.' : 'Use GET here.', { loc: ['request', 'method'], type: 'value_error.method' }),
          { headers: { Allow: found.post ? 'GET, HEAD, POST, OPTIONS' : 'GET, HEAD, OPTIONS' } })
      }
      reply = await found.run({ request, env, ctx, search: at < 0 ? '' : request.url.slice(at + 1).replace(/#.*$/s, '') })
    } catch (e) {
      reply = explain(e, name)
      if (e?.headers) reply.headers = e.headers
    }
    const ms = now() - start
    stats.hit(env, ctx, { name, status: reply.status, ms })
    return send(reply, { ms, rate, head })
  }

  /** The hourly self-check: one real picture, past the cache and the limiter. */
  async function scheduled(env, ctx) {
    const start = now()
    let status = 500
    let ok = false
    try {
      const reply = await image('petpet', { request: new Request('https://api.dagpi.xyz/'), env, ctx, search: `url=${encodeURIComponent(SAMPLE)}`, fresh: true })
      status = reply.status
      ok = status === 200 && engine.sniff(reply.body) === 'gif'
    } catch (e) {
      status = explain(e, 'check').status
    }
    await stats.check(env, { ok, status, ms: now() - start }).catch(e => log('unexpected', 'check', e?.name))
    await stats.flush(env)
  }

  return { handle, scheduled, stats, paint, fault }
}

function safePath(url) {
  const path = new URL(url).pathname
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}
