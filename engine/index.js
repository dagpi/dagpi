import { EngineError } from './core/error.js';
import { parse as parseParams } from './core/params.js';
import { runChain } from './core/run.js';
import registry from './effects/registry.js';

export { EngineError } from './core/error.js';
export { common, paramsOf, platforms } from './core/params.js';
export { probe, read, sniff } from './core/read.js';

export const effects = new Map(registry.map(e => [e.name, e]));

const find = name => {
  if (typeof name !== 'string') return name;
  const effect = effects.get(name);
  if (!effect) throw new EngineError(404, `There is no effect called "${name}"`, { loc: ['path', 'effect'], type: 'value_error.effect' });
  return effect;
};

// Clean parameters for one effect, or an EngineError with status 422.
export const parse = (effect, raw) => parseParams(find(effect), raw);

// See core/run.js for the options and the result.
export const run = async (names, clips, raw, env, options = {}) => (
  runChain((Array.isArray(names) ? names : [names]).map(find), clips, raw, env, { ...options, find })
);
