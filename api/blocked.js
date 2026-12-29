// Catches the listed words through the common disguises: digits, accents, look-alike letters, stretched or spaced letters.

const SWAP = {
  0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '€': 'e',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', к: 'k', т: 't', п: 'n', ο: 'o', α: 'a', ι: 'i', ε: 'e', κ: 'k', ν: 'v', ı: 'i', ɡ: 'g',
}

const plain = s => s.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase()
const squash = s => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
// A mark at the end of a word is punctuation, inside the word it stands for a letter.
const swap = s => [...s.replace(/[!|]+(?=[^\p{L}\p{N}]|$)/gu, ' ')].map(c => SWAP[c] ?? c).join('')

// "c+" lets letters stretch; a doubled letter in the word must stay doubled, so country names pass.
const stretch = word => word.replace(/(.)\1*/g, run => (run.length > 1 ? `${run[0]}{${run.length},}` : `${run[0]}+`))

export function createFilter({ start = [], whole = [], phrases = [] }) {
  const words = new RegExp(`^(?:(?:${start.map(stretch).join('|')})|(?:${whole.map(stretch).join('|')})s*$)`)
  const known = phrases.map(p => ` ${p} `)
  return value => {
    const low = plain(value)
    const letters = squash(swap(low))
    // "a b c" written letter by letter becomes one word again.
    const tokens = letters.replace(/(?<=(?:^| )\S) (?=\S(?: |$))/g, '').split(' ')
    if (tokens.some(t => words.test(t))) return true
    const lines = [` ${squash(low)} `, ` ${letters} `]
    return known.some(p => lines.some(l => l.includes(p)))
  }
}
