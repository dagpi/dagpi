import { DurableObject } from 'cloudflare:workers'
import zlib from 'node:zlib'
import { effects, EngineError, parse, platforms, probe, read, run, sniff } from '../engine/index.js'
import { start } from '../engine/kernel/index.js'
import kernel from '../engine/kernel/kernel.wasm'
import embedded from '../out/embedded.js'
import limits from '../content/limits.json' with { type: 'json' }
import wtp from '../content/data/wtp.json' with { type: 'json' }
import flag from '../content/data/flag.json' with { type: 'json' }
import fact from '../content/data/fact.json' with { type: 'json' }
import joke from '../content/data/joke.json' with { type: 'json' }
import roast from '../content/data/roast.json' with { type: 'json' }
import yomama from '../content/data/yomama.json' with { type: 'json' }
import pickupline from '../content/data/pickupline.json' with { type: 'json' }
import ball from '../content/data/8ball.json' with { type: 'json' }
import captcha from '../content/data/captcha.json' with { type: 'json' }
import typeracer from '../content/data/typeracer.json' with { type: 'json' }
import blocked from './blocked.json' with { type: 'json' }
import { createApp } from './routes.js'

// The largest honest stream is one 16-bit RGBA picture at the input limit; anything longer is a bomb.
const LONGEST = limits.inputSide * (limits.inputSide * 8 + 1) + 65536

const codec = {
  // The reader passes the size it expects and turns a failure into its own error.
  inflate: (bytes, most = LONGEST) => zlib.inflateSync(bytes, { maxOutputLength: Math.min(most, LONGEST) }),
  deflate: (bytes, level) => zlib.deflateSync(bytes, { level }),
}

const bytesOf = v => (v instanceof Uint8Array ? v : new Uint8Array(v))
const built = Object.fromEntries(Object.entries(embedded).map(([name, v]) => [name, bytesOf(v)]))

start(kernel)

const app = createApp({
  engine: { effects, platforms, parse, run, read, probe, sniff, EngineError },
  codec,
  embedded: built,
  dataFiles: { wtp, flag, fact, joke, roast, yomama, pickupline, '8ball': ball, captcha, typeracer },
  limits,
  blocked,
})

/** Draws pictures and stores nothing. See drawn() in routes.js for the reason it exists. */
export class Studio extends DurableObject {
  last = Promise.resolve()

  // One picture at a time: decoded frames are large, and only one can be worked on at once anyway.
  paint(job) {
    const mine = this.last.then(() => app.paint(job, this.env)).catch(e => ({ failure: app.fault(e) }))
    this.last = mine.then(() => {})
    return mine
  }
}

export default {
  fetch: (request, env, ctx) => app.handle(request, env, ctx),
  scheduled: (event, env, ctx) => app.scheduled(env, ctx),
}
