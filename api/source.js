import { ApiError } from './respond.js'

const SOURCE = { url: 'url', image: 'url', avatar: 'url', url2: 'url2', image2: 'url2', avatar2: 'url2' }

// Names old bots send. They end an unencoded address even where the effect ignores them.
const COMMON = [
  ...Object.keys(SOURCE), 'github', 'github2', 'size', 'speed', 'format', 'for', 'matte', 'fit', 'country',
  'text', 'username', 'dark', 'top_text', 'bottom_text', 'flag', 'transparent', 'pixels',
]

const DISCORD = ['cdn.discordapp.com', 'media.discordapp.net']
const ATTACHMENT = /^\/(ephemeral-)?attachments\//

// Parameters that belong to the address itself when a bot pastes it without encoding.
const PIECES = {
  'cdn.discordapp.com': ['ex', 'is', 'hm', 'size', 'format', 'quality', 'width', 'height', 'animated'],
  'pbs.twimg.com': ['format', 'name'],
  'avatars.githubusercontent.com': ['v', 's', 'u'],
  'gravatar.com': ['s', 'd', 'r'],
}
PIECES['media.discordapp.net'] = PIECES['cdn.discordapp.com']
PIECES['www.gravatar.com'] = PIECES['secure.gravatar.com'] = PIECES['gravatar.com']

// URLSearchParams survives broken percent signs; decodeURIComponent throws on them.
const decode = s => s.split('&').map(x => new URLSearchParams('v=' + x).get('v')).join('&')

const hostOf = raw => /^https?:\/\/([^/?#]+)/i.exec(raw)?.[1].toLowerCase()

/**
 * Reads a raw query string. Most bots paste the picture address without encoding it, so its own
 * parameters arrive as ours; they are put back while the last known name is that address.
 * Returns { params, url, url2 }.
 */
export function parseQuery(query, names = []) {
  const known = new Set([...COMMON, ...names])
  const list = []
  let open = null
  for (const segment of query.split('&')) {
    const part = segment.replace(/^(url2?|image2?|avatar2?)(?=https?(:|%3a))/i, '$1=')
    const eq = part.indexOf('=')
    const name = decode(eq < 0 ? part : part.slice(0, eq)).trim().toLowerCase()
    if (!name) continue
    if (open?.takes.has(name)) {
      open.entry.raw += '&' + part
      open.takes.delete(name)
      continue
    }
    open = null
    if (!known.has(name)) continue
    const entry = { name, raw: eq < 0 ? '' : part.slice(eq + 1) }
    list.push(entry)
    open = SOURCE[name] ? opened(entry) : null
  }
  const out = { params: {}, url: '', url2: '' }
  for (const { name, raw } of list) {
    const value = decode(raw)
    if (SOURCE[name]) out[SOURCE[name]] ||= tidy(value)
    else if (value !== '' && !(name in out.params)) out.params[name] = value
  }
  return out
}

// An encoded address, or one without its own "?", is complete: what follows it is ours. Some clients
// encode only the & and = inside it.
function opened(entry) {
  const pieces = PIECES[hostOf(entry.raw)]
  const q = entry.raw.indexOf('?')
  if (!pieces || q < 0 || /%(26|3d)/i.test(entry.raw.slice(q))) return null
  const has = entry.raw.slice(q + 1).split('=', 1)[0].toLowerCase()
  return { entry, takes: new Set(pieces.filter(p => p !== has)) }
}

export function tidy(value) {
  let v = value.trim()
  if (/^https?%3a/i.test(v)) v = decode(v)
  return v.replace(/\s/g, '%20')
}

const bad = message => new ApiError(400, message, { type: 'value_error.url' })

export function createSource({ limits, blocked = [], sniff, probe, fetch }) {
  const exact = new Set(limits.hosts.filter(h => !h.startsWith('*.')))
  const under = limits.hosts.filter(h => h.startsWith('*.')).map(h => h.slice(1))
  const maxBytes = limits.inputMB * 1024 * 1024
  const banned = blocked.map(normal).filter(Boolean)

  function check(value) {
    let u
    try {
      u = new URL(value)
    } catch {
      throw bad('Your ImageUrl is badly framed. Write the full address, starting with https://')
    }
    if (u.protocol !== 'https:') throw bad('Your ImageUrl is badly framed. Only https addresses are accepted.')
    if (u.username || u.password || u.port) {
      throw bad('Your ImageUrl is badly framed. Remove the port or the login part from the address.')
    }
    if (!exact.has(u.hostname) && !under.some(h => u.hostname.endsWith(h))) {
      throw bad(`Pictures cannot be read from ${u.hostname.slice(0, 80)}. Use one of the hosts listed at https://dagpi.xyz/docs or send the file with POST.`)
    }
    if (u.hostname === 'github.com' && !/^\/[a-z\d_-]+\.png$/i.test(u.pathname)) {
      throw bad('From github.com only profile pictures work: https://github.com/NAME.png')
    }
    const place = normal(u.hostname + u.pathname)
    if (banned.length && (!place || banned.some(b => place === b || place.startsWith(b + '/')))) throw bad('This picture address is blocked.')
    u.hash = ''
    return u
  }

  async function follow(first, signal) {
    let u = first
    for (let hop = 0; ; hop++) {
      const res = await fetch(u.href, {
        redirect: 'manual',
        // Without this the source picture could stay in the zone cache far longer than the promised hour.
        cache: 'no-store',
        signal,
        headers: { Accept: 'image/png,image/gif,image/jpeg,*/*;q=0.1', 'User-Agent': 'Dagpi/1.0 (+https://dagpi.xyz)' },
      })
      const next = res.status >= 300 && res.status < 400 && res.headers.get('location')
      if (!next) return res
      drop(res)
      if (hop >= limits.redirects) throw bad('The picture address redirects too many times. Use the final address.')
      u = check(new URL(next, u).href)
    }
  }

  function refused(u, res) {
    drop(res)
    return bad(attached(u)
      ? `Discord answered ${res.status}. Links to attachments expire after about a day. Use a fresh link or send the file with POST.`
      : `Unable to connect to image url. The host answered ${res.status}.`)
  }

  /**
   * Discord scales an attachment to any width and height it is given, also to a wrong shape. When the
   * address does not tell the shape, the file itself is opened. Returns { all } when it can be used as
   * it is, otherwise { address } with the shape in it, to ask for a small copy.
   */
  async function look(u, px, bytes, signal) {
    const res = await follow(u, signal)
    if (!res.ok) throw refused(u, res)
    const heavy = Number(res.headers.get('content-length')) > bytes
    let shape = null
    const all = await collect(res.body, {
      bytes: heavy ? Infinity : bytes,
      peek(head) {
        const kind = sniff(head)
        if (kind === 'png' || kind === 'jpeg' || kind === 'gif') {
          try { shape = probe(head) } catch { /* cut off inside the header, more is coming */ }
        } else if (kind === 'webp') shape = webpShape(head)
        else if (head.length < 64) return undefined
        // Discord can turn some of the types we cannot read into PNG; web pages and the like end here.
        else if (kind && kind !== 'html') return false
        else checkType(kind)
        if (!(shape?.w > 0)) return head.length < 262144 ? undefined : false
        return kind !== 'webp' && !heavy && Math.min(shape.w, shape.h) <= px * 2 && Math.max(shape.w, shape.h) <= limits.inputSide
      },
    })
    if (all) return { all }
    const address = new URL(u)
    address.searchParams.set('width', shape?.w || limits.inputSide)
    address.searchParams.set('height', shape?.h || limits.inputSide)
    return { address }
  }

  /** Downloads one picture and returns its bytes. `px` is the side the effect needs, `moving` the same for a GIF. */
  async function load(address, { px = limits.sizeStill, moving = px, bytes = maxBytes, seconds = limits.fetchSeconds } = {}) {
    const original = check(address)
    let small = check(smaller(original, px, limits.inputSide, moving).href)
    const signal = AbortSignal.timeout(seconds * 1000)
    try {
      if (shapeless(original)) {
        const seen = await look(original, px, bytes, signal)
        if (seen.all) return seen.all
        small = check(smaller(seen.address, px, limits.inputSide, moving).href)
      }
      let res = await follow(small, signal)
      if (res.status >= 400 && res.status < 500) {
        const second = instead(small, original)
        if (second.href !== small.href) {
          drop(res)
          res = await follow(second, signal)
        }
      }
      if (!res.ok) throw refused(original, res)
      if (Number(res.headers.get('content-length')) > bytes) {
        drop(res)
        throw tooLarge(bytes)
      }
      return await collect(res.body, { bytes, sniff })
    } catch (e) {
      if (e instanceof ApiError) throw e
      throw bad(signal.aborted ? 'Unable to connect to image url within timeout' : 'Unable to connect to image url')
    }
  }

  return { check, load }
}

const attached = u => DISCORD.includes(u.hostname) && ATTACHMENT.test(u.pathname)
const sized = v => v > 0 && v < 100000
const shapeless = u => attached(u) && !(sized(u.searchParams.get('width')) && sized(u.searchParams.get('height')))

// The three kinds of WebP keep their size in different places.
function webpShape(b) {
  if (b.length < 30) return null
  const kind = b[15]
  if (kind === 0x58) return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) } // VP8X
  if (kind === 0x4c) return { w: 1 + (b[21] | (b[22] & 63) << 8), h: 1 + (b[22] >> 6 | b[23] << 2 | (b[24] & 15) << 10) } // VP8L
  return { w: b[26] | (b[27] & 63) << 8, h: b[28] | (b[29] & 63) << 8 }
}

// Not awaited: cancelling may wait for a consumer that never comes.
const drop = res => void res.body?.cancel().catch(() => {})

// One spelling for one place: hosts read %61 as a and // as /, and media.discordapp.net serves the
// same files as cdn.discordapp.com. '' when it cannot be told.
function normal(s) {
  try {
    const u = new URL('https://' + decodeURIComponent(s.replace(/^https:\/\//, '')).toLowerCase().replace(/\/+/g, '/'))
    return (u.hostname.replace(/^media\.discordapp\.net$/, 'cdn.discordapp.com') + u.pathname).replace(/\/$/, '')
  } catch {
    return ''
  }
}

const tooLarge = (bytes, loc) => new ApiError(413,
  `Image supplied was too large to be processed. The limit is ${+(bytes / 1048576).toFixed(2)} MB. Send a smaller copy.`,
  { loc, type: 'value_error.size' })

const NOT_READ = { webp: 'WebP', avif: 'AVIF', heic: 'HEIC', bmp: 'BMP' }

export function checkType(kind, loc) {
  if (kind === 'png' || kind === 'jpeg' || kind === 'gif') return
  throw new ApiError(415, NOT_READ[kind]
    ? `File found was not of the Appropriate image type. It is ${NOT_READ[kind]}. Send PNG, JPEG or GIF.`
    : 'File found was not of the Appropriate image type. The address must lead to a PNG, JPEG or GIF file.',
  { loc, type: 'value_error.type' })
}

/**
 * Reads a stream while counting, so an endless or mislabelled body stops at the limit.
 * peek(bytes so far) says true to read on, false to leave (the result is null), undefined to be asked again.
 */
export async function collect(stream, { bytes, sniff, loc, peek }) {
  const parts = []
  let size = 0
  let known = !sniff
  const reader = stream?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    size += value.byteLength
    const stop = size > bytes ? () => { throw tooLarge(bytes, loc) }
      : !known && size >= 64 ? () => checkType(sniff(join(parts, size)), loc)
        : null
    if (!stop && !peek) continue
    try {
      if (stop) {
        stop()
        known = true
      }
      const said = peek?.(join(parts, size))
      if (said === false) {
        reader.cancel().catch(() => {})
        return null
      }
      if (said) peek = null
    } catch (e) {
      reader.cancel().catch(() => {})
      throw e
    }
  }
  const all = join(parts, size)
  if (!known) checkType(sniff(all), loc)
  return all
}

function join(parts, size) {
  if (parts.length === 1) return parts[0]
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.byteLength
  }
  return all
}

const step = (list, px) => list.find(s => s >= px) || list[list.length - 1]

// Wikimedia refuses thumbnail widths outside this set.
const WIKI = [120, 250, 330, 500, 960]

/** Rewrites an address to the smallest file the host offers for `px` (a GIF: `moving`), no side longer than `most`. Safe to apply twice. */
export function smaller(address, px, most = 1024, moving = px) {
  const u = new URL(address)
  const q = u.searchParams
  const host = u.hostname
  if (DISCORD.includes(host)) {
    const gif = /\.gif$/i.test(u.pathname)
    if (ATTACHMENT.test(u.pathname)) {
      if (shapeless(u)) return u
      const w = +q.get('width')
      const h = +q.get('height')
      // The shape is kept, scaled so that the short side still covers what is needed.
      const k = Math.min(1, step([64, 128, 256, 512, 1024], gif ? moving : px) / Math.min(w, h), most / Math.max(w, h))
      u.hostname = 'media.discordapp.net'
      q.set('width', Math.max(1, Math.round(w * k)))
      q.set('height', Math.max(1, Math.round(h * k)))
      q.delete('quality')
      q.delete('size')
      q.delete('animated')
      // format=png would freeze a moving picture on its first frame.
      if (gif) q.delete('format')
      else q.set('format', 'png')
    } else if (!u.pathname.startsWith('/external/')) {
      const moves = gif || (q.get('animated') === 'true' && /\/(a_[^/]+|emojis\/[^/]+)$/.test(u.pathname))
      u.pathname = u.pathname.replace(/(\.[a-z\d]+)?$/i, moves ? '.gif' : '.png')
      u.search = '?size=' + step([64, 128, 256, 512, 1024], moves ? moving : px)
    }
  } else if (host === 'github.com') {
    u.search = '?size=' + px
  } else if (host === 'avatars.githubusercontent.com' || host.endsWith('gravatar.com')) {
    q.delete('size')
    q.set('s', px)
  } else if (host === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
    u.pathname = u.pathname.replace(/:[a-z\d]+$/, '')
    q.set('name', 'small')
    if (q.get('format') === 'webp') q.set('format', 'jpg')
  } else if (host === 'i.imgur.com') {
    // Only plain ids take a size letter; five and seven characters are the two id lengths in use.
    const m = /^\/([a-z\d]{5}|[a-z\d]{7})\.(png|jpe?g|webp)$/i.exec(u.pathname)
    if (m) u.pathname = `/${m[1]}${px <= 160 ? 'm' : 'l'}.${/webp/i.test(m[2]) ? 'jpg' : m[2]}`
  } else if (host === 'upload.wikimedia.org') {
    u.pathname = wikimedia(u.pathname, step(WIKI, /\.gif$/i.test(u.pathname) ? moving : px))
  } else if (host === 'picsum.photos') {
    u.pathname = picsum(u.pathname, px, most)
  }
  return u
}

function wikimedia(path, side) {
  const thumb = /^(\/[^/]+\/[^/]+\/thumb\/.+\/)(\D*)(\d+)px-([^/]+)$/.exec(path)
  if (thumb) return +thumb[3] > side ? `${thumb[1]}${thumb[2]}${side}px-${thumb[4]}` : path
  const m = /^(\/[^/]+\/[^/]+)(\/[\da-f]\/[\da-f]{2}\/)([^/]+\.(png|jpe?g|gif|svg|webp))$/i.exec(path)
  if (!m) return path
  return `${m[1]}/thumb${m[2]}${m[3]}/${side}px-${m[3]}${/svg|webp/i.test(m[4]) ? '.png' : ''}`
}

function picsum(path, px, most) {
  const m = /^(\/(?:id\/[^/]+|seed\/[^/]+))?\/(\d+)(?:\/(\d+))?(?:\.(?:jpg|webp))?$/.exec(path)
  if (!m) return path
  const w = +m[2]
  const h = +(m[3] || w)
  const k = Math.min(1, px / Math.max(1, Math.min(w, h)), most / Math.max(1, w, h))
  return `${m[1] || ''}/${Math.max(1, Math.round(w * k))}/${Math.max(1, Math.round(h * k))}.jpg`
}

// What to try when the small form is refused: a still avatar asked for as GIF, or a picture smaller than the thumbnail.
function instead(small, original) {
  if (DISCORD.includes(small.hostname) && !ATTACHMENT.test(small.pathname) && small.pathname.endsWith('.gif')) {
    const u = new URL(small)
    u.pathname = u.pathname.replace(/gif$/, 'png')
    return u
  }
  const resized = ATTACHMENT.test(small.pathname) || /imgur|wikimedia|twimg|picsum/.test(small.hostname)
  return resized ? original : small
}
