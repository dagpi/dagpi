// Every reply leaves through send(), so the headers old client libraries crash without can never be missing.

export class ApiError extends Error {
  constructor(status, message, { loc = ['query', 'url'], type = 'value_error', msg = message, extra } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.loc = loc
    this.type = type
    this.msg = msg
    this.extra = extra
  }
}

export const missing = field =>
  new ApiError(422, `Field required: ${field}`, { loc: ['query', field], msg: 'field required', type: 'value_error.missing' })

// Old wrappers disagree on where the text lives, so all three places carry it.
export const errorBody = e => ({
  message: e.message,
  error: e.message,
  detail: [{ loc: e.loc, msg: e.msg ?? e.message, type: e.type }],
  ...e.extra,
})

const utf8 = new TextEncoder()

// The type stays bare: a charset suffix makes asyncdagpi reject the reply.
export const json = (data, { status = 200, cache = 'no-store', headers } = {}) =>
  ({ status, type: 'application/json', body: utf8.encode(JSON.stringify(data)), cache, headers })

export const picture = (body, type, { cache, headers } = {}) => ({ status: 200, type, body, cache, headers })

export const failure = e => json(errorBody(e), { status: e.status })

const EXPOSED = 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Left, X-Process-Time, Retry-After'

export function send(reply, { ms = 0, rate, head = false } = {}) {
  const h = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': EXPOSED,
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': reply.cache || 'no-store',
    // dagpirs slices the first seven characters, so the value is never shorter than eight.
    'X-Process-Time': (Math.max(0, ms) / 1000).toFixed(6),
    ...reply.headers,
  })
  if (rate) {
    h.set('X-RateLimit-Limit', String(rate.limit))
    h.set('X-RateLimit-Remaining', String(rate.remaining))
    h.set('X-RateLimit-Reset', String(rate.reset))
    if (reply.status === 429) h.set('X-RateLimit-Left', String(rate.remaining))
  }
  if (!reply.body) return new Response(null, { status: reply.status, headers: h })
  h.set('Content-Type', reply.type)
  h.set('Content-Length', String(reply.body.byteLength))
  return new Response(head ? null : reply.body, { status: reply.status, headers: h })
}

// One IPv6 customer owns a whole /64, so single addresses in it are not separate clients.
export function clientKey(ip) {
  if (!ip) return 'unknown'
  ip = ip.replace(/^::ffff:(?=[\d.]+$)/i, '')
  if (!ip.includes(':')) return ip
  const [left, right] = ip.toLowerCase().split('::')
  const a = left ? left.split(':') : []
  const b = right ? right.split(':') : []
  if (right !== undefined) while (a.length + b.length < 8) a.push('0')
  return a.concat(b).slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')
}

// Cloudflare's limiter only says yes or no; the local count exists to fill the header and is approximate.
export function createLimiter(limits, now = Date.now) {
  const span = limits.rateWindow
  let window = 0
  let seen = new Map()
  return async (request, env) => {
    const sec = Math.floor(now() / 1000)
    const start = sec - (sec % span)
    if (start !== window || seen.size > 20000) {
      window = start
      seen = new Map()
    }
    const proxy = limits.proxyNetworks.includes(request.cf?.asn)
    const limit = proxy ? limits.proxyRate : limits.rate
    const key = clientKey(request.headers.get('cf-connecting-ip'))
    const count = (seen.get(key) || 0) + 1
    seen.set(key, count)
    let success = true
    try {
      const binding = proxy ? env.LIMIT_PROXY : env.LIMIT
      if (binding) ({ success } = await binding.limit({ key }))
    } catch {
      // A broken limiter must not take the API down with it.
    }
    const ok = success && count <= limit
    return { ok, limit, remaining: ok ? limit - count : 0, reset: start + span }
  }
}
