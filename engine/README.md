# Dagpi engine

Turns pictures into GIF or PNG. Plain ES modules, no dependencies. Paths and commands on this page start in the top folder of the repository.

```js
import { read, run } from './engine/index.js';
import { env } from './test/env.mjs';

const clip = await read(bytes, env, { max: 256 });
const { bytes: gif, type } = await run('petpet', [clip], { speed: 2 }, env);
```

`env` holds the four things that differ between Node, browsers and Workers: `inflate`, `deflate`, `asset` and `emoji`. `test/env.mjs` is the version for Node.

## Write an effect

Create `engine/effects/wobble.js`:

```js
export default {
  name: 'wobble', title: 'Wobble', group: 'motion',
  people: 1, optional: 0, input: 'square',
  size: { api: 256, web: 256 },
  frames: { api: 10, web: 16 }, seconds: 0.8, // leave this line out for a still
  params: [{ name: 'amount', type: 'number', min: 1, max: 10, default: 4 }],
  draw({ stage, a, p, t }) {
    const swing = Math.sin(t * 2 * Math.PI) * p.amount;
    stage.image(a, { x: stage.w * swing / 100, rot: swing / 30, mask: 'circle' });
  },
};
```

- `draw` runs once per frame. `t` goes from 0 to 1.
- `a` is the picture, and `b` is the second one if the effect takes two. Never change their pixels, `a.d`.
- Write lengths as a fraction of `stage.w`, the width of the result.
- `draw` also gets `rnd()`, which returns the same random numbers for the same picture, and `memo(key, make)`, which keeps the result of a slow step for the next frames.
- An effect that uses drawings lists them, for example `art: ['jail/bars']` for `art-src/jail/bars.svg`. Fixed words go into a list called `words`.

Then:

```
node build/registry.mjs
node test/sheet.mjs wobble
node test/bench.mjs wobble
EFFECTS=wobble node --test test/effects.test.mjs
```

`registry.mjs` adds the effect to the list, `sheet.mjs` puts all frames into one picture for you to look at, and `bench.mjs` compares the drawing time with petpet. Raise `effects` in `content/limits.json` by one, or `npm test` complains about the count.
