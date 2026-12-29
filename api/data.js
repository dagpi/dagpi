// Shapes every entry into the exact fields old wrappers read. The content itself lives in content/data/*.json.

// FNV-1a: gives captcha and sentence pictures a stable file name that survives reordering the list.
export function imageId(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

const text = v => (v == null ? '' : String(v))
const number = v => (Number.isFinite(+v) ? +v : 0)
const array = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v])

/** One entry per endpoint: `field` names the value when the file holds plain strings. */
export const DATA = {
  wtp: {
    title: 'Whose silhouette is it?',
    field: 'name',
    shape: (e, link) => {
      const d = e.Data || e
      return {
        Data: {
          ...d,
          Type: array(d.Type),
          abilities: array(d.abilities),
          ascii: text(d.ascii),
          height: number(d.height),
          id: number(d.id),
          link: text(d.link),
          name: text(d.name),
          weight: number(d.weight),
        },
        question: link(e.question, 'wtp'),
        answer: link(e.answer, 'wtp'),
      }
    },
  },
  flag: {
    title: 'Whose flag is it?',
    field: 'flag',
    shape: (e, link) => ({
      // dagpirs panics when any of these is null.
      Data: {
        ...e.Data,
        area: number(e.Data?.area),
        capital: text(e.Data?.capital),
        ccn3: text(e.Data?.ccn3),
        currency: array(e.Data?.currency),
        callingCode: array(e.Data?.callingCode).map(text),
        region: text(e.Data?.region),
        subregion: text(e.Data?.subregion),
      },
      flag: link(e.flag, 'flags'),
    }),
  },
  fact: { title: 'Fact', field: 'fact', shape: e => ({ ...e, fact: text(e.fact) }) },
  joke: { title: 'Joke', field: 'joke', shape: e => ({ id: text(e.id).replace(/\D/g, '') || '0', joke: text(e.joke) }) },
  roast: { title: 'Roast', field: 'roast', shape: e => ({ roast: text(e.roast) }) },
  yomama: {
    title: 'Yo mama joke',
    field: 'description',
    // The document and the TypeScript types name this field differently, so both are sent.
    shape: e => {
      const joke = text(e.description || e.joke)
      return { description: joke, joke }
    },
  },
  pickupline: {
    title: 'Pickup line',
    field: 'joke',
    shape: e => ({ category: text(e.category) || 'cheesy', joke: text(e.joke), nsfw: false }),
  },
  '8ball': { title: 'Magic ball answer', field: 'response', shape: e => ({ response: text(e.response) }) },
  captcha: {
    title: 'Captcha',
    field: 'answer',
    shape: (e, link) => {
      const answer = text(e.answer).toLowerCase()
      return { image: link(e.image || imageId(answer), 'captcha'), answer }
    },
  },
  typeracer: {
    title: 'Typing race sentence',
    field: 'sentence',
    shape: (e, link) => ({ image: link(e.image || imageId(text(e.sentence)), 'typeracer'), sentence: text(e.sentence) }),
  },
}

const listOf = file => (Array.isArray(file) ? file : Object.values(file || {}).find(Array.isArray)) || []

/** `files` maps an endpoint name to its parsed JSON, `cdn` is a bare host name. */
export function createData(files, cdn, random = Math.random) {
  const link = (value, folder) => {
    let path = text(value).replace(/^\//, '')
    if (/^https?:/.test(path)) return path
    if (!path.includes('/')) path = `${folder}/${path}`
    if (!/\.[a-z]+$/.test(path)) path += '.png'
    return `https://${cdn}/${path}`
  }
  const names = Object.keys(DATA).filter(name => listOf(files[name]).length)
  const at = (name, index) => {
    const list = listOf(files[name])
    const entry = list[index]
    return DATA[name].shape(typeof entry === 'string' ? { [DATA[name].field]: entry } : entry, link)
  }
  return {
    names,
    title: name => DATA[name].title,
    sample: name => at(name, 0),
    pick: name => at(name, Math.floor(random() * listOf(files[name]).length)),
  }
}
