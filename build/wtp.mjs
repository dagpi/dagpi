// Builds content/data/wtp.json and assets/wtp/*.png from PhyloPic silhouettes and Wikidata sizes.
// Usage: node build/wtp.mjs [cache folder]
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cache = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'silhouette-build'))
const out = path.join(site, 'assets/wtp')
fs.mkdirSync(cache, { recursive: true })
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })

const agent = { 'User-Agent': 'SilhouetteBuilder/1.0' }
const FREE = ['https://creativecommons.org/publicdomain/zero/1.0/', 'https://creativecommons.org/publicdomain/mark/1.0/']

// Taxon name on Wikidata, display name, class, behaviours, PhyloPic image.
// The last item is set where Wikidata files a body length under "height".
const ANIMALS = [
  ['Allosaurus', 'Allosaurus', 'Reptile', 'ambush hunting; slashing bites', 'b8dfc9c4-26ca-4e25-b7b6-8bc483bd9be0'],
  ['Mammut', 'American mastodon', 'Mammal', 'browsing twigs; stripping branches', '447b96ce-9df1-44bc-9076-357bb01b7db9'],
  ['Anchiceratops', 'Anchiceratops', 'Reptile', 'grazing low plants; horn display', 'b983c1da-a884-416b-bea1-11d55181b912'],
  ['Ankylosaurus', 'Ankylosaurus', 'Reptile', 'tail clubbing; armoured defence', '8a8a2525-e97d-4505-8085-7958f8d36137'],
  ['Apatosaurus', 'Apatosaurus', 'Reptile', 'treetop browsing; tail whipping', '845f10ca-0c90-4f65-b277-c7ae6faae1f7'],
  ['Fratercula arctica', 'Atlantic puffin', 'Bird', 'diving for fish; digging burrows', '18ff6244-3ec9-4750-a29a-aaad7e2f14ad', 'length'],
  ['Ambystoma mexicanum', 'Axolotl', 'Amphibian', 'regrowing limbs; breathing with gills', '99c89d19-488d-496a-9fb9-cf4f76da7297'],
  ['Amphicyon', 'Bear dog', 'Mammal', 'chasing prey; crushing bones', '33ada84e-026c-4af8-9de3-01eade53d730'],
  ['Brachiosaurus', 'Brachiosaurus', 'Reptile', 'high browsing; swallowing leaves whole', '2003b4f6-7b8d-4c98-9797-1aca028dc2ac'],
  ['Carnotaurus', 'Carnotaurus', 'Reptile', 'fast sprinting; horn display', '07ac345a-7b69-4f99-a3fd-84b4d08fcd80'],
  ['Ursus spelaeus', 'Cave bear', 'Mammal', 'winter sleeping; eating plants', 'da8a59b3-d3ec-4ed6-9dbc-5c48532115bf'],
  ['Ceratosaurus', 'Ceratosaurus', 'Reptile', 'slicing bites; horn display', '4d7d38eb-0973-4bac-b7c7-99e63c40fe82'],
  ['Chalicotherium', 'Chalicotherium', 'Mammal', 'knuckle walking; pulling down branches', '33a00ce3-1fae-450d-b65f-7084a62dfecc'],
  ['Oncorhynchus tshawytscha', 'Chinook salmon', 'Fish', 'leaping waterfalls; finding its home river', '9150be88-6910-4374-aa54-a7f8f3d79fb6'],
  ['Mammuthus columbi', 'Columbian mammoth', 'Mammal', 'grazing; sparring with tusks', '3866663c-e4ac-426f-b1cc-0f73955d0ed6'],
  ['Zootoca vivipara', 'Common lizard', 'Reptile', 'giving birth to live young; dropping its tail', 'b471c37e-8e9e-4ef2-a486-1fdee807b85a'],
  ['Corvus corax', 'Common raven', 'Bird', 'solving puzzles; mimicking sounds; caching food', 'd5ff5181-ce9a-4b3e-93a9-12d90cc91d73'],
  ['Corythosaurus', 'Corythosaurus', 'Reptile', 'resonant calling; grazing in herds', '9f34bd6e-160b-4efc-91fd-d269441dd544'],
  ['Daeodon', 'Daeodon', 'Mammal', 'scavenging; bone cracking', 'f9d16638-b5d8-4321-a0af-0cd67e4740be'],
  ['Deinocheirus', 'Deinocheirus', 'Reptile', 'wading; scooping up water plants', '79676d45-ee23-469a-be96-2d79acfe6dcb'],
  ['Desmatosuchus', 'Desmatosuchus', 'Reptile', 'rooting in soil; spiked defence', '77736ac8-c667-4649-b2a9-fa9e701cdafb'],
  ['Dilophosaurus', 'Dilophosaurus', 'Reptile', 'crest display; running down prey', 'a850f783-f3ae-4bd7-abe2-649c890367d1'],
  ['Diprotodon', 'Diprotodon', 'Mammal', 'seasonal migration; grazing in herds', '0dd852df-bb80-456f-ab3f-d8bf011ca2a1'],
  ['Aenocyon dirus', 'Dire wolf', 'Mammal', 'pack hunting; bone crushing', 'd913b75d-3055-48e2-b597-78cfbceac165'],
  ['Raphus cucullatus', 'Dodo', 'Bird', 'eating fallen fruit; nesting on the ground', '01bbffec-312c-493a-bcd3-e9361ed3435d'],
  ['Doedicurus', 'Doedicurus', 'Mammal', 'tail clubbing; grazing', 'c65573fb-2659-46b9-b7a0-065232a2a08b'],
  ['Elasmotherium', 'Elasmotherium', 'Mammal', 'grazing the steppe; galloping', 'c6c2bf30-95d4-4593-bb72-627bbc9fe319'],
  ['Aepyornis', 'Elephant bird', 'Bird', 'laying giant eggs; browsing', 'fe387db8-6863-4898-be7c-4a6c001e186f'],
  ['Embolotherium', 'Embolotherium', 'Mammal', 'browsing soft leaves; ramming rivals', 'a4a9d430-3e2e-4227-8b20-615b7d260822'],
  ['Canis simensis', 'Ethiopian wolf', 'Mammal', 'digging out rodents; living in packs', '96adba97-2fad-4d87-89f3-63ec358dd038'],
  ['Vespula germanica', 'German wasp', 'Insect', 'building paper nests; stinging', '4f616714-d7c9-41fa-963e-bac8c1932623'],
  ['Dinornis', 'Giant moa', 'Bird', 'browsing shrubs; swallowing gizzard stones', 'e7657f52-5d6f-4746-a9f4-b3d1ede2251a'],
  ['Architeuthis dux', 'Giant squid', 'Cephalopod', 'deep diving; tentacle grabbing; ink clouds', 'f9cdcc12-a5a3-49df-865c-c33d118552a9', 'length'],
  ['Giganotosaurus', 'Giganotosaurus', 'Reptile', 'hunting large prey; slicing bites', 'cf75413c-6985-400e-9389-81d7007e5d91'],
  ['Gigantopithecus', 'Gigantopithecus', 'Mammal', 'chewing tough plants; foraging on the ground', '220f788b-b758-4b7b-88a1-62a27dd29042'],
  ['Glyptodon', 'Glyptodon', 'Mammal', 'armoured defence; grazing', '936735ed-c08a-4315-b291-1a19ca4e4ffd'],
  ['Pinguinus impennis', 'Great auk', 'Bird', 'underwater flying; nesting in colonies', '1eb2195d-8035-4d59-bfe2-ee7af9ca0132'],
  ['Sphyraena barracuda', 'Great barracuda', 'Fish', 'bursts of speed; ambush hunting', 'b89902e1-4130-442a-9d70-a7bd34d1e658'],
  ['Hyaenodon', 'Hyaenodon', 'Mammal', 'shearing meat; scent tracking', '1e691125-3591-47c3-a1c0-30030e4adb38'],
  ['Varanus komodoensis', 'Komodo dragon', 'Reptile', 'venomous biting; tasting the air', 'ce6a78bc-3ef1-4d60-ab40-113eb84c7802'],
  ['Kronosaurus', 'Kronosaurus', 'Reptile', 'ambush swimming; crushing bites', 'cc9e2603-b8f9-414c-a09b-8b8ae3da6343'],
  ['Liopleurodon', 'Liopleurodon', 'Reptile', 'four flipper swimming; hunting at sea', '52d69849-6f8c-40dc-8cfb-7f28e1506911'],
  ['Thylacoleo', 'Marsupial lion', 'Mammal', 'climbing trees; gripping with thumb claws', '21dde05e-dcb4-416c-bb2a-0faec8bf4d9c'],
  ['Moeritherium', 'Moeritherium', 'Mammal', 'wading; eating water plants', '8d681007-62df-4003-985b-3b112dc03872'],
  ['Cygnus olor', 'Mute swan', 'Bird', 'upending to feed; hissing at intruders', '05cd7d8c-6b2c-4b97-b7b8-053559019eeb'],
  ['Pachyrhinosaurus', 'Pachyrhinosaurus', 'Reptile', 'living in herds; shoving rivals', 'da8f7c54-89aa-4c97-87eb-e6ea778ebd6e'],
  ['Paraceratherium', 'Paraceratherium', 'Mammal', 'treetop browsing; walking long distances', '12fc9c0f-3b9e-4cc1-a184-df6abfbbe3e9'],
  ['Parasaurolophus', 'Parasaurolophus', 'Reptile', 'trumpeting through its crest; living in herds', 'ef954cac-604a-4e1f-9b8d-bd92bf3cc3f6'],
  ['Pteranodon', 'Pteranodon', 'Reptile', 'soaring over the sea; catching fish', '0433aae5-9d7b-4a19-9de3-767c38ed9412'],
  ['Sarcosuchus', 'Sarcosuchus', 'Reptile', 'river ambush; conical teeth for gripping', '973a3596-cbea-4387-bb3c-de1de641a573'],
  ['Homotherium', 'Scimitar-toothed cat', 'Mammal', 'endurance chasing; slashing bites', '991ea832-6bc0-4ae4-b6a4-10759bc22ffe'],
  ['Scutosaurus', 'Scutosaurus', 'Reptile', 'grinding tough plants; armoured defence', 'c5a448bf-0119-4735-8366-c237d855a1a0'],
  ['Enhydra lutris', 'Sea otter', 'Mammal', 'cracking shells with stones; floating asleep', 'd3a78afb-1b9e-45e0-b6f4-144d79f399f0'],
  ['Secodontosaurus', 'Secodontosaurus', 'Reptile', 'sail display; snapping at narrow gaps', '76f62786-a7bc-4473-8f5d-dc39b51912be'],
  ['Segnosaurus', 'Segnosaurus', 'Reptile', 'raking leaves with claws; browsing', '0f195f49-b914-4e91-a2c8-709de3a9b996'],
  ['Nothrotheriops', 'Shasta ground sloth', 'Mammal', 'sheltering in caves; browsing desert shrubs', '6d0c872b-1d01-4d4d-a4ba-3448aebfadcf'],
  ['Arctodus', 'Short-faced bear', 'Mammal', 'scavenging; long distance walking', '30782d52-5978-4be4-9367-3493538cca0d'],
  ['Procoptodon', 'Short-faced giant kangaroo', 'Mammal', 'striding upright; reaching high branches', '32c52ba0-49c1-4a14-b758-954f68e00edc'],
  ['Smilodon', 'Smilodon', 'Mammal', 'wrestling prey down; sabre biting', '4fd1c790-178d-4f00-a558-542e974ae6af'],
  ['Spinosaurus', 'Spinosaurus', 'Reptile', 'wading for fish; sail display', '0dd7eaf6-1caf-4579-9f42-340fa9f34c48'],
  ['Stegosaurus', 'Stegosaurus', 'Reptile', 'tail spiking; low browsing', '429d71d8-2940-449b-838b-a5b7f1733eba'],
  ['Mustela erminea', 'Stoat', 'Mammal', 'chasing rabbits; changing coat in winter', '001f56ab-8383-4dfb-9673-67872280449e', 'length'],
  ['Palaeoloxodon antiquus', 'Straight-tusked elephant', 'Mammal', 'browsing; grazing in small herds', 'e6beff81-167d-4882-b86f-24ef9a405835'],
  ['Struthiomimus', 'Struthiomimus', 'Reptile', 'fast sprinting; picking at plants', '72d740f3-17f2-460f-b04b-fa9bb6b3e00f'],
  ['Thylacinus cynocephalus', 'Thylacine', 'Mammal', 'night hunting; opening its jaws very wide', '47f44ce1-7847-4f52-a8fd-c27506f39d20'],
  ['Gekko gecko', 'Tokay gecko', 'Reptile', 'climbing walls; barking at night', '264fa655-afd7-451c-8f27-e0a9557376e6'],
  ['Triceratops', 'Triceratops', 'Reptile', 'horn sparring; cropping tough plants', '0388ee19-b40e-46fd-92f5-8ef6b9075590'],
  ['Cygnus columbianus', 'Tundra swan', 'Bird', 'long migrations; whooping calls', 'b0420177-022d-4386-8bac-ba23fbdad6c6'],
  ['Tyrannosaurus rex', 'Tyrannosaurus rex', 'Reptile', 'bone crushing bites; tracking by smell', '6a38b924-85c4-46b6-a04a-0e53f2f4d77f'],
  ['Velociraptor', 'Velociraptor', 'Reptile', 'pinning prey with claws; night hunting', 'fc9271c1-c59d-41bf-941e-9c5a084169c7'],
  ['Rhincodon typus', 'Whale shark', 'Fish', 'filter feeding; deep diving', '07a435aa-0db6-4054-8854-2db3010c8162'],
  ['Mammuthus primigenius', 'Woolly mammoth', 'Mammal', 'clearing snow with tusks; living in herds', '6f0acd79-1f7d-402f-8679-dc3036b1a504'],
  ['Coelodonta antiquitatis', 'Woolly rhinoceros', 'Mammal', 'grazing; sweeping snow aside', 'e6d3526b-9ce9-4144-96e0-b2587b4c6a74'],
]

async function cached(name, load, pause) {
  const file = path.join(cache, name)
  if (!fs.existsSync(file)) {
    const res = await load()
    if (!res.ok) throw new Error(`${name}: answered ${res.status}`)
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
    await new Promise(r => setTimeout(r, pause))
  }
  return fs.readFileSync(file)
}

async function sizes(prop) {
  const names = ANIMALS.map(a => `"${a[0]}"`).join(' ')
  const query = `SELECT ?st ?name ?v ?page WHERE { VALUES ?name { ${names} } ?t wdt:P225 ?name; p:${prop} ?st.
    ?st psn:${prop} ?n. ?n wikibase:quantityAmount ?v. OPTIONAL { ?page schema:about ?t; schema:isPartOf <https://en.wikipedia.org/> } }`
  const text = await cached(`${prop}.json`, () => fetch('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: { ...agent, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query }),
  }), 3000)
  const map = new Map()
  for (const b of JSON.parse(text).results.bindings) {
    const entry = map.get(b.name.value) ?? { values: [], page: null }
    entry.values.push(Number(b.v.value))
    entry.page ??= b.page?.value ?? null
    map.set(b.name.value, entry)
  }
  return map
}

// The median drops the odd egg or newborn that is listed among adults.
function median(list) {
  const s = [...list].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const neat = v => Number(v.toPrecision(4))

const COLS = 60, ROWS = 24, RAMP = '.:+#@'
async function drawing(png) {
  // A text cell is about twice as tall as it is wide.
  const { data, info } = await sharp(png).resize({ width: COLS * 4, height: ROWS * 8, fit: 'inside' }).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  const left = Math.floor((COLS * 4 - info.width) / 2), top = Math.floor((ROWS * 8 - info.height) / 2)
  const lines = []
  for (let r = 0; r < ROWS; r++) {
    let line = ''
    for (let c = 0; c < COLS; c++) {
      let sum = 0
      for (let y = r * 8; y < r * 8 + 8; y++) {
        for (let x = c * 4; x < c * 4 + 4; x++) {
          const px = x - left, py = y - top
          if (px >= 0 && py >= 0 && px < info.width && py < info.height) sum += data[py * info.width + px]
        }
      }
      line += RAMP[Math.round(sum / (32 * 255) * (RAMP.length - 1))]
    }
    lines.push(line)
  }
  return lines.join('\n')
}

const W = 640, H = 480, PAD = 48
async function plate(shape, ink, ground, file) {
  const { data, info } = await sharp(shape).resize({ width: W - 2 * PAD, height: H - 2 * PAD, fit: 'inside' }).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  const layer = await sharp({ create: { width: info.width, height: info.height, channels: 3, background: ink } })
    .joinChannel(data, { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer()
  await sharp({ create: { width: W, height: H, channels: 3, background: ground } })
    .composite([{ input: layer, gravity: 'centre' }]).removeAlpha()
    .png({ palette: true, colours: 16, dither: 0, effort: 10, compressionLevel: 9 }).toFile(path.join(out, file))
}

const mass = await sizes('P2067'), height = await sizes('P2048'), length = await sizes('P2043')
const records = [], credits = []
for (const [taxon, name, type, does, uuid, label] of ANIMALS) {
  const kg = mass.get(taxon), tall = height.get(taxon) ?? length.get(taxon)
  if (!kg || !tall) throw new Error(`${name}: no size on Wikidata`)
  const info = JSON.parse(await cached(`${uuid}.json`, () => fetch(`https://api.phylopic.org/images/${uuid}`, { headers: agent }), 700))
  if (!FREE.includes(info._links.license.href)) throw new Error(`${name}: licence is ${info._links.license.href}`)
  const raster = info._links.rasterFiles.toSorted((a, b) => parseInt(b.sizes) - parseInt(a.sizes))[0]
  const picture = await cached(`${uuid}.png`, () => fetch(raster.href, { headers: agent }), 700)
  const shape = await sharp(picture).ensureAlpha().trim({ background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()

  const id = part => createHash('sha256').update(part + uuid).digest('hex').slice(0, 12)
  const question = id('q') + '.png', answer = id('a') + '.png'
  await plate(shape, '#1E2328', '#E8EEF1', question)
  await plate(shape, '#C22F1F', '#E8EEF1', answer)
  records.push({
    Data: {
      name, Type: [type], abilities: does.split('; '),
      height: neat(median(tall.values) * 100), weight: neat(median(kg.values)),
      measure: label ?? (height.has(taxon) ? 'height' : 'length'),
      id: records.length + 1, link: kg.page ?? tall.page, ascii: await drawing(shape),
    },
    question: `wtp/${question}`, answer: `wtp/${answer}`,
  })
  credits.push(`| ${name} | ${info.attribution ?? 'not named'} | ${info._links.license.href.includes('zero') ? 'CC0 1.0' : 'Public Domain Mark 1.0'} | https://www.phylopic.org/images/${uuid} |`)
}
fs.writeFileSync(path.join(site, 'content/data/wtp.json'), JSON.stringify(records, null, 1) + '\n')
// Pasted into SOURCES.md.
fs.writeFileSync(path.join(cache, 'credits.md'), credits.join('\n') + '\n')
console.log(records.length, 'animals')
for (const { Data: d } of records) console.log(d.name, '|', d.height, 'cm', d.measure, '|', d.weight, 'kg |', d.link)
