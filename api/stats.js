import { ApiError } from './respond.js'

const DAY = 86400000
const FLUSH_AFTER = 20000 // waitUntil keeps a request alive for at most 30 seconds
const HIT = `INSERT INTO hits (status, day, name, count, ms) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (status, day, name) DO UPDATE SET count = count + excluded.count, ms = ms + excluded.ms`
const TOTAL = `INSERT INTO days (day, requests, images, data, errors, ms) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (day) DO UPDATE SET requests = requests + excluded.requests, images = images + excluded.images,
  data = data + excluded.data, errors = errors + excluded.errors, ms = ms + excluded.ms`

const dayOf = ms => new Date(ms).toISOString().slice(0, 10)

export function createStats(limits, { now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let rows = new Map()
  let planned = -Infinity
  let kept = null

  function add(row) {
    const key = `${row.status} ${row.day} ${row.name}`
    const old = rows.get(key)
    if (old) {
      old.count += row.count
      old.ms += row.ms
    } else if (rows.size < 1000) rows.set(key, row)
  }

  /** Counts in memory. One waiting request per isolate writes the whole batch. */
  function hit(env, ctx, { name, status, ms }) {
    if (!env.DB) return
    add({ status, day: dayOf(now()), name, count: 1, ms: Math.max(0, Math.round(ms)) })
    // A cancelled request never writes, so the plan expires instead of blocking the next one.
    if (now() - planned < FLUSH_AFTER * 2) return
    planned = now()
    ctx.waitUntil(sleep(FLUSH_AFTER).then(() => flush(env)))
  }

  async function flush(env) {
    planned = -Infinity
    if (!env.DB || !rows.size) return
    const batch = rows
    rows = new Map()
    const days = new Map()
    const work = []
    for (const r of batch.values()) {
      work.push(env.DB.prepare(HIT).bind(r.status, r.day, r.name, r.count, r.ms))
      const d = days.get(r.day) || { requests: 0, images: 0, data: 0, errors: 0, ms: 0 }
      d.requests += r.count
      d.ms += r.ms
      if (r.status === 200 && r.name.startsWith('image/')) d.images += r.count
      if (r.status === 200 && r.name.startsWith('data/')) d.data += r.count
      if (r.status >= 500) d.errors += r.count
      days.set(r.day, d)
    }
    for (const [day, d] of days) work.push(env.DB.prepare(TOTAL).bind(day, d.requests, d.images, d.data, d.errors, d.ms))
    try {
      await env.DB.batch(work)
    } catch {
      for (const r of batch.values()) add(r)
    }
  }

  async function build(env) {
    const today = dayOf(now())
    const from = dayOf(now() - (limits.statsDays - 1) * DAY)
    const [days, top, last, checks] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM days WHERE day >= ? ORDER BY day').bind(from),
      env.DB.prepare(`SELECT name, SUM(count) AS count FROM hits WHERE status = 200 AND day >= ? AND name LIKE 'image/%'
        GROUP BY name ORDER BY count DESC, name LIMIT 10`).bind(from),
      env.DB.prepare('SELECT at, ok, status, ms FROM checks ORDER BY at DESC LIMIT 1'),
      env.DB.prepare('SELECT COUNT(*) AS total, SUM(ok) AS ok FROM checks WHERE at >= ?').bind(now() - limits.statsDays * DAY),
    ])
    const zero = { requests: 0, images: 0, data: 0, errors: 0 }
    const line = d => ({ requests: d.requests, images: d.images, data: d.data, errors: d.errors })
    const sum = days.results.reduce((s, d) => {
      for (const k in s) s[k] += d[k]
      return s
    }, { ...zero })
    const check = last.results[0]
    const total = checks.results[0]
    return {
      updated: new Date(now()).toISOString(),
      today: line(days.results.find(d => d.day === today) || zero),
      month: { days: limits.statsDays, ...sum },
      daily: days.results.map(d => ({ day: d.day, ...line(d) })),
      top: top.results.map(t => ({ name: t.name.slice(6), count: t.count })),
      check: check ? { at: new Date(check.at).toISOString(), ok: !!check.ok, status: check.status, ms: check.ms } : null,
      checks: { total: total?.total || 0, ok: total?.ok || 0 },
    }
  }

  const none = () => new ApiError(404, 'This copy of Dagpi keeps no statistics.', { loc: ['path', 'name'], type: 'value_error.unknown' })

  /** The /stats answer. Kept in memory and in D1, because every location would otherwise rescan the counters. */
  async function summary(env) {
    if (!env.DB) throw none()
    const life = limits.statsCacheMinutes * 60000
    if (kept && now() - kept.at < life) return kept.data
    // The database of a new copy is empty until somebody creates the tables.
    const row = await env.DB.prepare('SELECT at, body FROM summary WHERE id = 1').first().catch(e => { throw /no such table/i.test(e?.message) ? none() : e })
    if (row && now() - row.at < life) {
      kept = { at: row.at, data: JSON.parse(row.body) }
      return kept.data
    }
    const data = await build(env)
    kept = { at: now(), data }
    await env.DB.prepare('INSERT INTO summary (id, at, body) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, body = excluded.body')
      .bind(kept.at, JSON.stringify(data)).run()
    return data
  }

  async function check(env, { ok, status, ms }) {
    if (!env.DB) return
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO checks (at, ok, status, ms) VALUES (?, ?, ?, ?)').bind(now(), ok ? 1 : 0, status, Math.round(ms)),
      env.DB.prepare('DELETE FROM checks WHERE at < ?').bind(now() - 90 * DAY),
    ])
  }

  return { hit, flush, summary, check }
}
