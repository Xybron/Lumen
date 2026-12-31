// Shared matching rules for manual song finding, both in the local library and
// when ranking online catalogue results. These derive comparison keys only;
// stored titles and lyrics are never rewritten.

export const NEGATIONS = new Set([
  'not', 'no', 'nor', 'never', 'without', 'cannot', 'neither', 'nothing', 'nobody', 'nowhere',
  'cant', 'wont', 'dont', 'isnt', 'wasnt', 'werent', 'arent', 'couldnt', 'shouldnt', 'wouldnt',
  'didnt', 'doesnt', 'hasnt', 'havent', 'hadnt', 'mustnt', 'aint',
]);

// Spoken forms that lyrics and operators write differently. Each is offered as
// an extra way to match; the typed word itself still matches first.
const EXPANSIONS: Record<string, string[]> = {
  im: ['i am'], ive: ['i have'], ill: ['i will'], youre: ['you are'], youve: ['you have'], youll: ['you will'], hes: ['he is'], shes: ['she is'],
  its: ['it is'], tis: ['it is'], twas: ['it was'], weve: ['we have'], theyre: ['they are'], theyve: ['they have'], theyll: ['they will'],
  thats: ['that is'], theres: ['there is'], heres: ['here is'], whats: ['what is'], whos: ['who is'], wheres: ['where is'], lets: ['let us'],
  dont: ['do not'], doesnt: ['does not'], didnt: ['did not'], cant: ['can not', 'cannot'], cannot: ['can not'], wont: ['will not'], isnt: ['is not'],
  arent: ['are not'], wasnt: ['was not'], werent: ['were not'], havent: ['have not'], hasnt: ['has not'], hadnt: ['had not'],
  couldnt: ['could not'], wouldnt: ['would not'], shouldnt: ['should not'], mustnt: ['must not'],
  gonna: ['going to'], wanna: ['want to'], gotta: ['got to'], oer: ['over'], eer: ['ever'], neer: ['never'], thru: ['through'], o: ['oh'], oh: ['o'],
  ur: ['your', 'you are'],
};
// Text-message spellings operators type quickly: "i luv u lord".
const TEXTING: Record<string, string> = { u: 'you', ur: 'your', luv: 'love', cos: 'because', coz: 'because', cuz: 'because', bcos: 'because', bcoz: 'because' };
for (const [short, word] of Object.entries(TEXTING)) EXPANSIONS[short] ??= [word];
/** The ordinary word for a text-message spelling, if this is one. */
export function textingWord(word: string): string | undefined { return Object.hasOwn(TEXTING, word) ? TEXTING[word] : undefined; }
const CONTRACTED = new Map<string, string[]>();
for (const [short, forms] of Object.entries(EXPANSIONS)) for (const form of forms) CONTRACTED.set(form, [...(CONTRACTED.get(form) ?? []), short]);
/** Other spellings of one typed word: "theres" → "there is", "over" → "oer". */
export function wordExpansions(word: string): string[][] {
  return [...(Object.hasOwn(EXPANSIONS, word) ? EXPANSIONS[word] : []), ...(CONTRACTED.get(word) ?? [])].map(form => form.split(' '));
}
/** One-word spellings of two typed words: "there is" → "theres". */
export function pairContractions(left: string, right: string) { return CONTRACTED.get(`${left} ${right}`) ?? []; }

// Letters without a Unicode decomposition. Operators type the plain letter,
// most often for Akan/Twi, Ga and Ewe text: e for ɛ, o for ɔ.
const SPECIAL: Record<string, string> = {
  'ɛ': 'e', 'ɔ': 'o', 'ə': 'e', 'ǝ': 'e', 'ɑ': 'a', 'ɩ': 'i', 'ɪ': 'i', 'ʊ': 'u', 'ŋ': 'n', 'ɲ': 'ny', 'ɖ': 'd', 'ƒ': 'f',
  'ɣ': 'g', 'ʋ': 'v', 'ɓ': 'b', 'ɗ': 'd', 'ƙ': 'k', 'ƴ': 'y', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd',
  'ł': 'l', 'ı': 'i', 'þ': 'th', 'ð': 'd', 'ħ': 'h', 'ŧ': 't', 'ʃ': 'sh',
};
const SPECIAL_PATTERN = new RegExp(`[${Object.keys(SPECIAL).join('')}]`, 'gu');
const LETTER = /\p{L}/u, NUMBER = /\p{N}/u, MARK = /\p{M}/u;
const JOINERS = new Set([0x27, 0x2019, 0x2018, 0x2bc, 0x60, 0xb4, 0x2d, 0x2010, 0x2011]);
const ORDINAL = /^(?:\d+(?:st|nd|rd|th|s|x|am|pm)|x\d+)$/i;

export function foldText(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(SPECIAL_PATTERN, letter => SPECIAL[letter]);
}
function clean(value: string) { return foldText(value).replace(/[^\p{L}\p{N}]/gu, ''); }
export function characterLength(value: string) {
  let size = 0;
  for (let index = 0; index < value.length; index++) { const code = value.charCodeAt(index); if (code < 0xdc00 || code > 0xdfff) size++; }
  return size;
}

const LETTER_KIND = 1, DIGIT_KIND = 2, MARK_KIND = 3;
function kindOf(code: number) {
  if (code < 128) return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) ? LETTER_KIND : code >= 48 && code <= 57 ? DIGIT_KIND : 0;
  const character = String.fromCodePoint(code);
  return LETTER.test(character) ? LETTER_KIND : NUMBER.test(character) ? DIGIT_KIND : MARK.test(character) ? MARK_KIND : 0;
}

/** One searchable word. Several forms can share a position: "W’ase" is found as
 * wase, w or ase, and Twi typed with ASCII stand-ins (")kronkron", "y3") is
 * found by the plain-letter spelling people type (okronkron, ye). */
interface Span { forms: string[]; start: number; end: number }
function scan(text: string, parts: boolean, questions = parts): Span[] {
  const codes: number[] = [], offsets: number[] = [], kinds: number[] = [];
  for (let index = 0; index < text.length;) {
    const code = text.codePointAt(index)!;
    codes.push(code); offsets.push(index); kinds.push(kindOf(code));
    index += code > 0xffff ? 2 : 1;
  }
  offsets.push(text.length);
  const size = codes.length, spans: Span[] = [];
  const letterAt = (index: number) => index < size && kinds[index] === LETTER_KIND;
  const questionRunEnd = (index: number) => { while (index < size && codes[index] === 63) index++; return index; };
  let depth = 0;
  for (let start = 0; start < size;) {
    const code = codes[start], kind = kinds[start];
    // A closing parenthesis with no opening one on the line stands in for ɔ
    // in imported Twi text; a question mark next to letters often stood in for ɛ.
    const opens = kind === LETTER_KIND || kind === DIGIT_KIND || (code === 41 && depth === 0 && letterAt(start + 1)) || (questions && code === 63 && letterAt(questionRunEnd(start)));
    if (!opens) {
      if (code === 10) depth = 0; else if (code === 40) depth++; else if (code === 41 && depth > 0) depth--;
      start++; continue;
    }
    // A: stand-ins read as letters. B: stand-ins dropped, as ordinary punctuation.
    const a: string[] = [''], b: string[] = [''];
    let index = start, previous = 0, substituted = false;
    while (index < size) {
      const current = codes[index], currentKind = kinds[index];
      if (currentKind === LETTER_KIND || currentKind === DIGIT_KIND || (currentKind === MARK_KIND && index > start)) {
        const character = String.fromCodePoint(current);
        a[a.length - 1] += character; b[b.length - 1] += character;
        if (currentKind !== MARK_KIND) previous = currentKind;
        index++; continue;
      }
      if (current === 41 && depth === 0 && (previous === LETTER_KIND || previous === 4 || letterAt(index + 1))) {
        a[a.length - 1] += 'o'; substituted = true; previous = 4; index++; continue;
      }
      if (current === 63 && questions) {
        const end = questionRunEnd(index);
        if (previous === LETTER_KIND || previous === 4 || letterAt(end)) {
          a[a.length - 1] += 'e'.repeat(end - index); substituted = true; previous = 4; index = end; continue;
        }
        break;
      }
      if (JOINERS.has(current) && previous && index + 1 < size && (kinds[index + 1] === LETTER_KIND || kinds[index + 1] === DIGIT_KIND)) {
        a.push(''); b.push(''); index++; continue;
      }
      // Thousands separators: 10,000 and 10.000 are the number 10000.
      if ((current === 44 || current === 46) && previous === DIGIT_KIND && index + 3 < size
        && kinds[index + 1] === DIGIT_KIND && kinds[index + 2] === DIGIT_KIND && kinds[index + 3] === DIGIT_KIND
        && (index + 4 >= size || (kinds[index + 4] !== DIGIT_KIND && kinds[index + 4] !== LETTER_KIND))) { index++; continue; }
      break;
    }
    let variants = substituted ? [a, b] : [a];
    // Many leave out the first letter of "Ɔkronkron", as they can with ")kronkron".
    if ((code === 0x254 || code === 0x186) && /^.\p{L}{3}/u.test(a[0])) variants.push([a[0].slice(1), ...a.slice(1)]);
    // "3" typed for ɛ inside a word (y3, b3nya), never in ordinals or numbers.
    const joined = a.join('');
    if (joined.includes('3') && /\p{L}/u.test(joined) && !/[0-24-9]/.test(joined) && !ORDINAL.test(joined)) {
      variants = [...variants.map(variant => variant.map(part => part.replace(/3/g, 'e'))), ...variants];
    }
    const forms = new Set<string>();
    for (const variant of variants) {
      const whole = clean(variant.join(''));
      if (whole) forms.add(whole);
      if (parts && variant.length > 1 && !NEGATIONS.has(whole)) for (const part of variant) { const value = clean(part); if (value) forms.add(value); }
    }
    if (forms.size) spans.push({ forms: [...forms], start: offsets[start], end: offsets[index] });
    start = index;
  }
  return spans;
}

export interface TextToken { value: string; position: number; start: number; end: number }
export function textTokens(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  scan(text, true).forEach((span, position) => { for (const value of span.forms) tokens.push({ value, position, start: span.start, end: span.end }); });
  return tokens;
}
/** Word offsets by textTokens() position, for excerpts and highlights. */
export function wordSpans(text: string) { return scan(text, true).map(({ start, end }) => ({ start, end })); }

export interface QueryWord { forms: string[]; negation: boolean; exactOnly: boolean; numeric: boolean }
export function queryWords(query: string): QueryWord[] {
  // People do not type "?" for ɛ; in a query it is only punctuation.
  return scan(query, false, false).map(({ forms }) => {
    const negation = forms.some(form => NEGATIONS.has(form));
    return { forms, negation, exactOnly: negation || characterLength(forms[0]) === 1, numeric: /^\p{N}+$/u.test(forms[0]) };
  });
}

// Words people confuse because they sound alike. Both spellings are real words,
// so ordinary typo rules never offer one for the other: "their is power",
// "hear I am to worship", "before the thrown", "it is well with my sole".
const HOMOPHONE_GROUPS = [
  'here hear', 'there their theyre', 'your youre', 'whose whos', 'the thee', 'whole hole', 'holy wholly', 'praise prays preys', 'praised prayed',
  'pray prey', 'reign rain rein', 'reigns rains reins', 'reigned rained', 'reigning raining', 'son sun', 'sons suns', 'soul sole', 'souls soles',
  'peace piece', 'right write rite', 'one won', 'altar alter', 'altars alters', 'throne thrown', 'past passed', 'heard herd', 'morning mourning',
  'morn mourn', 'knew new', 'through threw', 'presence presents', 'dear deer', 'heal heel', 'night knight', 'nights knights', 'lead led',
  'raise rays', 'road rode', 'sight site', 'veil vale', 'breath breathe', 'breathes breaths', 'cross crossed',
].map(group => group.split(' '));
const HOMOPHONES = new Map<string, string[]>();
for (const group of HOMOPHONE_GROUPS) for (const word of group) HOMOPHONES.set(word, [...(HOMOPHONES.get(word) ?? []), ...group.filter(other => other !== word)]);
/** Real words that sound like this one. */
export function homophones(word: string) { return HOMOPHONES.get(word) ?? []; }

/** British and American spellings of the same word: saviour/savior,
 * honoured/honored, baptise/baptize, sceptre/scepter. */
export function spellingVariants(word: string) {
  if (word.length < 5 || /[^a-z]/.test(word)) return [];
  const variants: string[] = [];
  let match = /^(.+[^o])our(s|ed|ing|able|ably|ite|ites|er|ers|ful|less)?$/.exec(word);
  if (match) variants.push(`${match[1]}or${match[2] ?? ''}`);
  else if ((match = /^(.+[^o])or(s|ed|ing|able|ably|ite|ites|er|ers|ful|less)?$/.exec(word))) variants.push(`${match[1]}our${match[2] ?? ''}`);
  if ((match = /^(.{3,})is(e|es|ed|ing|er|ers|ation|ations)$/.exec(word))) variants.push(`${match[1]}iz${match[2]}`);
  else if ((match = /^(.{3,})iz(e|es|ed|ing|er|ers|ation|ations)$/.exec(word))) variants.push(`${match[1]}is${match[2]}`);
  if ((match = /^(.+[^aeiou])re(s|d)?$/.exec(word))) variants.push(`${match[1]}er${match[2] === 'd' ? 'ed' : match[2] ?? ''}`);
  else if ((match = /^(.+[^aeiouy])er(s|ed)?$/.exec(word))) variants.push(`${match[1]}re${match[2] === 'ed' ? 'd' : match[2] ?? ''}`);
  return variants;
}

/** A looser English sound key for words the library does not know: vowels
 * merge and silent letters drop, so almity finds almighty, nite finds night
 * and thrown finds throne. Too loose for real words (love/live share a key). */
export function phoneticKey(term: string) {
  if (/[^a-z]/.test(term)) return soundKey(term);
  let key = term.replace(/^(?:kn|gn|pn)/, 'n').replace(/^wr/, 'r').replace(/^wh/, 'w').replace(/^x/, 's').replace(/mb$/, 'm')
    .replace(/tch/g, 'ch').replace(/dg(?=[eiy])/g, 'j').replace(/ph/g, 'f').replace(/(?<=[aeiouy])gh/g, '').replace(/gn(?=$|[^aeiouy])/g, 'n')
    .replace(/sch/g, 'sk').replace(/ck/g, 'k').replace(/qu/g, 'kw').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/z/g, 's');
  key = key.replace(/([aeiou])[wh](?![aeiouy])/g, '$1').replace(/(?<=.)y/g, 'i');
  if (key.length > 3) key = key.replace(/([^aeiou])e$/, '$1');
  // A silent e before an ending: loves/luvs, loved/luvd.
  if (key.length > 4) key = key.replace(/([^aeiou])e([sd])$/, '$1$2');
  return key.replace(/[aeiou]+/g, 'a').replace(/(.)\1+/g, '$1');
}

/** A coarse sound-alike key: hallelujah/haleluya, hosanna/hossana, emmanuel/emanuel. */
export function soundKey(term: string) {
  if (/\p{N}/u.test(term)) return term;
  let key = term.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k').replace(/z/g, 's').replace(/wh/g, 'w').replace(/j/g, 'y').replace(/(.)\1+/gu, '$1');
  if (key.length > 3) key = key.replace(/([aeiou])h$/, '$1');
  return key;
}

/** Banded optimal-string-alignment distance, including the common adjacent
 * transposition ("graec"). Stops as soon as the result must exceed maximum. */
export function editDistance(left: string, right: string, maximum: number) {
  const a = /[^\u0000-\u007f]/.test(left) ? Array.from(left) : left, b = /[^\u0000-\u007f]/.test(right) ? Array.from(right) : right;
  if (Math.abs(a.length - b.length) > maximum) return maximum + 1;
  let before: number[] = [], previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = Array(b.length + 1).fill(maximum + 1) as number[];
    current[0] = i;
    let smallest = i <= maximum ? i : maximum + 1;
    for (let j = Math.max(1, i - maximum); j <= Math.min(b.length, i + maximum); j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) current[j] = Math.min(current[j], before[j - 2] + 1);
      smallest = Math.min(smallest, current[j]);
    }
    if (smallest > maximum) return maximum + 1;
    before = previous; previous = current;
  }
  return previous[b.length];
}

export const QUALITY = { exact: 1, joined: 0.95, elided: 0.9, restored: 0.85, sound: 0.8, typo: 0.72, phonetic: 0.7, shortTypo: 0.66, unfinishedTypo: 0.62, nearSound: 0.6, doubleTypo: 0.56, missingLetter: 0.55 } as const;
export function prefixQuality(typed: string, word: string) { return 0.86 + 0.1 * (characterLength(typed) / characterLength(word)); }
export function allowedTypos(size: number) { return size >= 8 ? 2 : size >= 3 ? 1 : 0; }

let lastTyped = '', lastTypedKey = '';
function typedPhonetic(typed: string) {
  if (typed !== lastTyped) { lastTyped = typed; lastTypedKey = phoneticKey(typed); }
  return lastTypedKey;
}

/** How well a typed word matches one indexed word, from 1 (identical) down to
 * an uncertain typo; 0 for no match. Callers decide whether typos are allowed. */
export function rateWord(typed: string, word: string, options: { prefix: boolean; typos: boolean }) {
  if (typed === word) return { quality: QUALITY.exact, corrected: false, prefix: false };
  const size = characterLength(typed);
  if (options.prefix && size >= 2 && word.startsWith(typed)) return { quality: prefixQuality(typed, word), corrected: false, prefix: true };
  if (!options.typos || size < 3 || size > 40 || /^\p{N}+$/u.test(typed) || NEGATIONS.has(typed) || NEGATIONS.has(word)) return null;
  const maximum = allowedTypos(size), length = characterLength(word);
  if (length < size - maximum) return null;
  const distance = editDistance(typed, word, maximum);
  const typedSound = soundKey(typed), wordSound = soundKey(word);
  let quality = 0;
  if (distance <= maximum) quality = distance === 1 ? (size >= 5 ? QUALITY.typo : QUALITY.shortTypo) : QUALITY.doubleTypo;
  // The right letters in a slightly wrong order: grate for great, form for from.
  if (quality < QUALITY.shortTypo && size >= 4 && length === size && [...typed].sort().join('') === [...word].sort().join('') && editDistance(typed, word, 2) <= 2) {
    quality = size >= 5 ? QUALITY.typo : QUALITY.shortTypo;
  }
  if (typedSound === wordSound && size >= 3) quality = Math.max(quality, QUALITY.sound);
  else if (size >= 5 && quality < QUALITY.nearSound && editDistance(typedSound, wordSound, 1) <= 1) quality = QUALITY.nearSound;
  if (quality < QUALITY.phonetic && Math.abs(length - size) <= 3 && typedPhonetic(typed) === phoneticKey(word)) quality = QUALITY.phonetic;
  // An unfinished word with one typo inside the typed part: "amzin" for amazing.
  if (!quality && options.prefix && size >= 4 && length > size) {
    const characters = Array.from(word);
    for (const cut of [size - 1, size, size + 1]) {
      if (cut < length && editDistance(typed, characters.slice(0, cut).join(''), 1) <= 1) { quality = QUALITY.unfinishedTypo; break; }
    }
  }
  return quality ? { quality, corrected: true, prefix: false } : null;
}
