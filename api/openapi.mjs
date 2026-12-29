// The document is derived from the effect registry and the data list, so a new effect appears here by itself.

const TYPES = {
  int: p => ({ type: 'integer', ...range(p) }),
  number: p => ({ type: 'number', ...range(p) }),
  bool: () => ({ type: 'boolean' }),
  choice: p => ({ type: 'string', enum: p.choices }),
  text: p => ({ type: 'string', ...(p.max ? { maxLength: p.max } : {}) }),
  colour: () => ({ type: 'string', description: 'Hex colour without the number sign.', examples: ['c22f1f'] }),
  country: () => ({ type: 'string', description: 'Two-letter country code.', examples: ['us'] }),
}

const range = ({ min, max }) => ({ ...(min != null && { minimum: min }), ...(max != null && { maximum: max }) })

const query = (name, schema, description, required = false) => ({ name, in: 'query', required, description, schema })

export const isMoving = effect => !!effect.frames

function own(effect) {
  return (effect.params || []).map(p => {
    const schema = (TYPES[p.type] || TYPES.text)(p)
    if (p.default !== undefined && typeof p.default !== 'function') schema.default = p.default
    return query(p.name, schema, p.description || `The ${p.name.replaceAll('_', ' ')} for this effect.`, !!p.required)
  })
}

// Good enough for JSON made by our own code: the first entry stands for all.
export function schemaOf(value) {
  if (value === null) return {}
  if (Array.isArray(value)) return { type: 'array', items: value.length ? schemaOf(value[0]) : {} }
  if (typeof value === 'object') {
    return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, schemaOf(v)])),
    }
  }
  return { type: Number.isFinite(value) ? 'number' : typeof value }
}

export function openapi({ effects, data, limits, at = 'https://api.dagpi.xyz' }) {
  const paths = {}
  const ref = name => ({ $ref: `#/components/responses/${name}` })
  const errors = codes => Object.fromEntries(codes.map(c => [c, ref('Error')]))
  const shared = ['size', 'speed', 'format', 'for', 'matte', 'fit'].map(n => ({ $ref: `#/components/parameters/${n}` }))
  const binary = Object.fromEntries(['image/png', 'image/jpeg', 'image/gif'].map(t => [t, { schema: { type: 'string', format: 'binary' } }]))

  for (const [name, effect] of effects) {
    const taken = new Set((effect.params || []).map(p => p.name))
    const two = (effect.people || 1) + (effect.optional || 0) > 1
    const parameters = [
      query('url', { type: 'string', format: 'uri' }, 'Address of the picture, percent-encoded. Leave it out if you send `github` instead.'),
      query('github', { type: 'string' }, 'A GitHub user name. Uses that profile picture.'),
      ...(two ? [
        query('url2', { type: 'string', format: 'uri' }, `Picture of the second person.${effect.people > 1 ? ' Required, unless `github2` is sent.' : ''}`),
        query('github2', { type: 'string' }, 'A GitHub user name for the second person.'),
      ] : []),
      ...own(effect),
      ...shared.filter(s => !taken.has(s.$ref.split('/').pop())),
    ]
    const base = {
      tags: ['Images'],
      summary: effect.title,
      responses: {
        200: {
          description: isMoving(effect) ? 'A moving GIF.' : 'A PNG, or a GIF when the source picture moves.',
          content: Object.fromEntries((isMoving(effect) ? ['image/gif', 'image/png'] : ['image/png', 'image/gif']).map(t => [t, { schema: { type: 'string', format: 'binary' } }])),
        },
        ...errors([400, 413, 415, 422, 429, 500]),
      },
    }
    const id = name.replace(/[^a-z\d]/gi, '_')
    paths[`/image/${name}/`] = {
      get: { operationId: `image_${id}`, ...base, parameters },
      post: {
        operationId: `image_${id}_upload`,
        ...base,
        description: 'Send the picture as the request body, or as the form field `image` (and `image2`). The result is never cached.',
        parameters: parameters.filter(p => !['url', 'github'].includes(p.name)),
        requestBody: {
          required: true,
          content: {
            ...binary,
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: { image: { type: 'string', format: 'binary' }, ...(two && { image2: { type: 'string', format: 'binary' } }) },
              },
            },
          },
        },
      },
    }
  }

  for (const name of data.names) {
    const example = data.sample(name)
    paths[`/data/${name}`] = {
      get: {
        operationId: `data_${name}`,
        tags: ['Data'],
        summary: data.title(name),
        responses: {
          200: { description: 'One random entry.', content: { 'application/json': { schema: schemaOf(example), example } } },
          ...errors([429, 500]),
        },
      },
    }
  }

  const component = (name, schema, description) => ({ [name]: query(name, schema, description) })
  return {
    openapi: '3.1.0',
    info: {
      title: 'Dagpi',
      version: '2.0.0',
      summary: 'Picture effects and game data for chat bots. No key.',
      description: `Every client gets ${limits.rate} requests per minute. An \`Authorization\` header from old code is ignored.`,
      contact: { name: 'Dagpi', url: 'https://dagpi.xyz/docs', email: 'contact@dagpi.xyz' },
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: at }],
    security: [],
    tags: [{ name: 'Images' }, { name: 'Data' }],
    paths,
    components: {
      parameters: {
        ...component('size', { type: 'integer', minimum: limits.sizeMin, maximum: limits.sizeMax }, 'Longest side of the picture in pixels. Captions, charts and cards add to it.'),
        ...component('speed', { type: 'number', minimum: limits.speedMin, maximum: limits.speedMax, default: 1 }, 'Playback speed of a moving result.'),
        ...component('format', { type: 'string', enum: limits.formats }, 'File format of the result.'),
        ...component('for', { type: 'string', enum: limits.platforms }, 'Fits the result into the limits of a platform.'),
        ...component('matte', { type: 'string' }, 'Background colour for half-transparent edges, as hex.'),
        ...component('fit', { type: 'string', enum: limits.fits, default: 'cover' }, 'Whether the picture fills the frame or fits inside it.'),
      },
      responses: { Error: { description: 'What went wrong and what to do.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
      schemas: {
        Error: {
          type: 'object',
          required: ['message', 'error', 'detail'],
          properties: {
            message: { type: 'string' },
            error: { type: 'string', description: 'Same text as `message`.' },
            detail: {
              type: 'array',
              items: {
                type: 'object',
                properties: { loc: { type: 'array', items: { type: 'string' } }, msg: { type: 'string' }, type: { type: 'string' } },
              },
            },
            alternative: { type: 'string', description: 'On retired endpoints: the path to use instead.' },
          },
        },
      },
    },
  }
}
