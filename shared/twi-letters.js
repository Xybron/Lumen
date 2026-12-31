// Twi, Ga and Ewe are written with ɔ and ɛ, which most keyboards don't have. People type ")" and "3" for them:
// ")d)" and "y3" have to be "ɔdɔ" and "yɛ" on a screen. A bracket, a list like "a)" and "x3" stay what they are.

const isLetter = (character = '') => /[\p{L}\p{M}]/u.test(character);
/** Letters of other alphabets that only look like ɔ and ɛ. */
const TWINS = { ε: 'ɛ', є: 'ɛ', Є: 'Ɛ', ͻ: 'ɔ', ↄ: 'ɔ', Ͻ: 'Ɔ', Ↄ: 'Ɔ' };
const twins = new RegExp(`[${Object.keys(TWINS).join('')}]`, 'gu'), latin = /[A-Za-zɔɛƆƐ]/;
/** "x3", "3rd", "3D", "V3" and "John3:16" are numbers. */
const isNumber = word => /[0-24-9]|[x×]3|3[x×]|^\P{L}*(?:3(?:rd|d|am|pm|times|e|è?me|er|fois)|(?:v|vs|ch|verse|chorus)3)\P{L}*$/iu.test(word);
const english = /(?<!\p{L})(?:the|and|of|you|your|is|are|was|for|with|my|his|our|that|this|will|have|from|who|when)(?!\p{L})/giu;
/** What can stand before a vowel in these languages, but is no word by itself. */
const onset = /^(?:[bdfghklmnprstwy]|[dghkt]w|[ghkn]y|n[dgkstw]|m[bfp])$/i;

/** A text with its letters written out, all of them small.
 * `sure` counts the ones that can't be anything else, twice in "y3" and ")hene". `likely` counts words such as "w)". */
function writeOut(text) {
  let sure = 0, likely = 0, open = 0;
  const written = text.replace(/[^\s([\]{}]+/g, word => isNumber(word) ? word
    : word.replace(/(?<=[\p{L}\p{M}])[3£€]+|[3£€]+(?=\p{L})/gu, (run, at) => { sure += /y/i.test(word[at - 1] ?? '') ? 2 : 1; return 'ɛ'.repeat(run.length); }));
  const now = written.split('');
  const stem = at => { let from = at; while (isLetter(now[from - 1])) from--; return now.slice(from, at).join(''); };
  const lineStart = at => now.lastIndexOf('\n', at - 1) + 1;
  /** "a) Praise, b) Prayer" is a list. */
  const inList = (at, word) => !now.slice(lineStart(at), at - word.length).join('').trim()
    && (/^(?:[aceijqvxz]|i{2,3}|iv|vi{1,3}|ix)$/i.test(word) || (word.length === 1 && /^\s*a\)/im.test(written)));
  /** Another ")" of this line that closes the same bracket better. */
  const closesLater = at => {
    for (let next = at + 1; next < now.length && now[next] !== '\n' && now[next] !== '('; next++) {
      if (now[next] === ')' && !isLetter(now[next + 1]) && !onset.test(stem(next))) return true;
    }
    return false;
  };
  for (let at = 0; at < now.length; at++) {
    if (now[at] === '(') open++;
    if (now[at] !== ')' && now[at] !== '¢') continue;
    const word = stem(at), next = now[at + 1] ?? '', real = now[at] === ')';
    // In "song)We" only a space is missing.
    const joined = word.length > 1 && /(?![ɔɛ])\p{Ll}$/u.test(word) && /\p{Lu}/u.test(next);
    if (/\d/.test(now[at - 1] ?? '') || joined || (word && inList(at, word))) { open = Math.max(0, open - 1); continue; }
    if (isLetter(next)) {
      const begins = !word && !open && /(?:^|\s)$/.test(now[at - 1] ?? '') && !/\d\s*$/.test(now.slice(lineStart(at), at).join(''));
      sure += begins && next === next.toLowerCase() ? 2 : !open || !word ? 1 : 0;
      now[at] = 'ɔ';
      continue;
    }
    const letter = onset.test(word);
    if (real && open) {
      const closes = letter ? now[at - word.length - 1] === '(' && !closesLater(at) : !(word && closesLater(at) && /[^aeiɛmnrwy]$/i.test(word));
      if (closes) { open--; continue; }
    }
    if (letter) likely++;
    const line = written.slice(lineStart(at)).split('\n', 1)[0];
    if (letter || (word && !/[aeiɛ]$/i.test(word) && line.search(english) < 0)) now[at] = 'ɔ';
  }
  return { text: now.join(''), sure, likely };
}

const lettersOf = text => text.replace(/[^\p{L}]/gu, '');
const inCapitals = letters => letters === letters.toUpperCase() && letters !== letters.toLowerCase();
/** Capital letters where the words around have them: "AD)" is "ADƆ", and ")kronkron" begins a line with "Ɔ". */
function withCapitals(before, after, linesBeginSo) {
  const isNew = at => after[at] !== before[at];
  const old = (from, to) => lettersOf(after.slice(from, to).split('').filter((_, i) => !isNew(from + i)).join(''));
  return after.replace(/[ɔɛ]/g, (letter, at) => {
    if (!isNew(at)) return letter;
    const left = after.slice(0, at), right = after.slice(at), rowEnd = right.search(/\n/);
    const word = [at - left.match(/[\p{L}\p{M}'’)\d]*$/u)[0].length, at + right.match(/^[\p{L}\p{M}'’)\d]*/u)[0].length];
    const row = [left.lastIndexOf('\n') + 1, rowEnd < 0 ? after.length : at + rowEnd];
    const around = [old(...word), old(...row), old(0, after.length)].find(({ length }) => length > 1) ?? '';
    const begins = linesBeginSo && /(?:^|\n|[.!?]\s)[^\p{L}\n]*$/u.test(left);
    return begins || inCapitals(around) ? letter.toUpperCase() : letter;
  });
}

/** Old imports lost the letters and left "?". Where the song has the same word once more, it is known what stood there.
 * Small letters, like in `writeOut`. */
function findLost(texts) {
  const known = new Map();
  for (const text of texts) for (const [found] of text.toLowerCase().matchAll(/[\p{L}\p{M}]*[ɔɛ][\p{L}\p{M}]*/gu)) {
    const key = found.replace(/[ɔɛ]/g, '?');
    known.set(key, (known.get(key) ?? new Set()).add(found));
  }
  return texts.map(text => text.replace(/[\p{L}\p{M}?]+/gu, found => {
    // At the end of a word "?" is a question, unless the word has no other vowel.
    const [, body = '', rest = ''] = found.match(/^(.*?[^?]\??|\?+)(\?*)$/u) ?? [], asks = body.endsWith('?') && /[aeiouɔɛ]/i.test(body);
    const key = asks ? body.slice(0, -1) : body, words = key.includes('?') ? known.get(key.toLowerCase()) : undefined;
    if (words?.size !== 1) return found;
    const [letters] = words;
    return key.replace(/\?/g, (_, at) => letters[at]) + (asks ? '?' : '') + rest;
  }));
}

/** The texts of one song, its title too, with ɔ and ɛ written out. `words` counts the words that are written differently now. */
export function writeTwiLetters(texts) {
  const clean = texts.map(text => text.replace(twins, (twin, at) => latin.test(text[at - 1] ?? '') || latin.test(text[at + 1] ?? '') ? TWINS[twin] : twin));
  const written = clean.map(writeOut), sure = written.reduce((sum, text) => sum + text.sure, 0), all = clean.join(' ');
  // A single "3" or ")" can be a slip in an English song.
  const foreign = (all.match(english)?.length ?? 0) * 20 < all.split(/\s+/).length;
  const typed = sure > 1 || (sure > 0 && (foreign || written.some(({ likely }) => likely) || /[ɔɛ]/i.test(all)));
  const starts = clean.flatMap(text => text.split('\n')).flatMap(line => line.match(/^[^\p{L})3?\n]*(\p{L})/u)?.[1] ?? []);
  const capital = starts.filter(letter => letter !== letter.toLowerCase()).length * 2 >= starts.length;
  const result = findLost(typed ? written.map(({ text }) => text) : clean).map((text, i) => withCapitals(clean[i], text, capital));
  const words = result.map((text, i) => { const old = texts[i].split(/\s+/); return text.split(/\s+/).filter((word, at) => word !== old[at]).length; });
  return { texts: result, words: words.reduce((sum, count) => sum + count, 0) };
}
