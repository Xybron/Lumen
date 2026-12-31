// Lyrics from the web are written down the way the artist sang them: echoes in brackets, "oh, yeah", "come on, sing it",
// "Leader:" and "x2". Here is what of a line a congregation sings. New words always stay, in brackets as well.

/** Lines with the same words are the same line, however they are written. */
export const wordsOf = line => line.normalize('NFKC').toLocaleLowerCase().replace(/×/g, 'x').replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

const PART = '(?:verses?|chorus|(?:pre|post) ?chorus|refrain|bridge|intro|outro|interlude|ending|tag|coda|vamp|hook|stanzas?)';
const TIMES = '(?:x ?\\d{1,2}|\\d{1,2} ?x|\\d{1,2} times|twice|thrice|bis)';
const markWords = new RegExp(`^(?:${TIMES}|(?:repeat|rpt)(?: (?:${TIMES}|${PART}|all|above|again|once|the|top|from|to|end|and|then|last|first|lines?|song|section|\\d{1,2}))*)$`);
const isMark = text => markWords.test(wordsOf(text));
/** A line that tells the band what to do, or that came along from a web page. */
const isMarkLine = row => !wordsOf(row) || isMark(row) || /^\[\s*repeat\b.*\]$/i.test(row) || /^repeat\s*[([]/i.test(row) ||
  new RegExp(`^repeat (?:the )?${PART}\\b`).test(wordsOf(row)) || /^(?:https?:\/\/|www\.)\S+$|^you might also like$|^\d*\s*embed$/i.test(row);

/** What the artist says and doesn't sing. */
const SPOKEN = '(?:spoken(?: words?| part)?|ad[ -]?libs?)';
const headingWords = new RegExp(`^(${PART}|${SPOKEN})( \\d{1,2})?(?: (?:${PART}|${SPOKEN}|${TIMES}|again|all|both|everyone|choir|leader|lead|men|women|ladies|solo))*$`);
/** "Chorus", "(chorus)", "# Verse 2:" or "Chorus: with words": here another part begins. */
export function headingOf(row) {
  const [, before, rest] = row.match(/^([^:]{1,30}):\s*(\S.*)$/) ?? [], alone = wordsOf(row).match(headingWords);
  const found = alone ?? (before ? wordsOf(before).match(headingWords) : undefined);
  if (!found || (!alone && new RegExp(`^${SPOKEN}$`).test(found[1]))) return;
  const name = `${found[1].replace(/^(pre|post) ?/, '$1-')}${found[2] ?? ''}`;
  // "[Verse 1: Ama]" says who sings, "Chorus: We are home" is the first line.
  return { name: name[0].toUpperCase() + name.slice(1), rest: alone || /^[([{].*[)\]}]$/.test(row) ? '' : rest };
}

/** Who sings. The others can also be words of a line, so they need a colon: "(All) my days" and "(Call) upon the light" stay. */
const VOICE = '(?:(?:worship )?leader|lead (?:vocals?|singer)|solo(?:ist)?|choir|congregation|response|men|women|ladies|backing(?: vocals?)?|bg?vs?|sopranos?|altos?|tenors?)';
const SINGERS = `(?:${VOICE}|lead|call(?:er)?|resp?|all|everybody|everyone|church|people|both|together|boys|girls|guys|group|bass|male|female|nnyeso)`;
const and = '(?:\\s*[&+/,]\\s*|\\s+and\\s+|\\s+)';
const more = `(?:${and}${SINGERS})*\\s*\\d?\\s*`;
const singerAt = new RegExp(`^(?:[([]?\\s*${SINGERS}${more}[)\\]]?\\s*:|[([]\\s*${VOICE}${more}[)\\]]|[([]\\s*${SINGERS}${more}[)\\]]\\s*$)\\s*`, 'i');
/** The words of a line without the marks around them: "x2", "||: :||" and who sings it. Of "repeat" and "♪ ♪" nothing is left. */
export function withoutMarks(row) {
  let text = row, before = '';
  while (text !== before) {
    before = text;
    text = text.replace(/\s*[([{]([^()[\]{}]+)[)\]}][\s.,;:!]*$/, (all, inside) => isMark(inside) ? '' : all)
      .replace(/^[([{]([^()[\]{}]+)[)\]}]\s*/, (all, inside) => isMark(inside) ? '' : all)
      .replace(/(\p{L}.*?)[\s,;–—-]+(?:[x×] ?\d{1,2}|\d{1,2} ?[x×])(?=[\s.,;:!]*[)\]}]?[\s.,;:!]*$)/iu, '$1')
      .replace(/^\s*(?:\|{1,2}:|\/{2,3})\s*|\s*(?::\|{1,2}|\/{2,3})\s*$/g, '')
      .replace(singerAt, '');
  }
  return isMarkLine(text) ? '' : text;
}

// "Oh" and "yeah" are sounds. "La la la" is a melody that somebody wrote, and "daa", "na", "woo" and "aha" are Twi words.
const CRY = '(?:ye+a+h+|ye+h+|he+y+|who+a+h*|wo+a+h+|who{2,}h*|wo{2,}h+|h+m+|m{2,}h*|u+h+|huh|o{2,}h+|oh{2,}|(?:oh){2,})', OH = '(?:oh|a+h+|e+h+)';
const cry = new RegExp(`^${CRY}$`), oh = new RegExp(`^${OH}$`);
const sounds = new RegExp(`^(?:(?:${CRY}|${OH})(?: |$))+$`), anySounds = new RegExp(`^(?:(?:${CRY}|${OH}|o+|e+|a{2,}|yea|hoo+|ei+|ao+)(?: |$))+$`);
const isWordless = line => anySounds.test(wordsOf(line));
const spokenLine = new RegExp(`^[([]?\\s*${SPOKEN}\\s*[:)\\]]`, 'i'), spokenPart = new RegExp(`^${SPOKEN}\\b|\\bspoken$`);

const CROWD = '(?:everybody|everyone|somebody|church|choir|yall|you all|ladies|band|congregation)';
const SHOUT = '(?:' + ['come on', 'cmon', 'lets go', 'here we go', '(?:one|two) more times?', 'one last time', '(?:help me )?sing (?:it|that|with me|it with me)', 'help me sing',
  'say (?:it|that)(?: with me)?', 'let me hear (?:you|ya)(?: (?:say|sing|shout|clap))?', 'i cant hear you', 'put your hands together', 'make some noise', 'are (?:you|yall) ready',
  'repeat after me', `${CROWD} (?:say|sing|shout|clap|now)`, `(?:say|sing) ${CROWD}`].join('|') + ')';
const FILL = `(?:${CRY}|${OH}|now|again|and|please|just|well|alright|okay|people|${CROWD})`;
const shout = new RegExp(`^(?:${FILL} )*${SHOUT}(?: (?:${FILL}|${SHOUT}))*$`);
/** In brackets behind a line, one word is enough to know that nobody sings it. */
const direction = new RegExp(`^(?:${VOICE}|${CROWD}|${SPOKEN}|all|nnyeso|sing|louder|clap(?:s|ping)?|i said|say what|all together|instrumental|music|(?:guitar |drum |piano )?solo|pause|key change|fades?(?: out)?|spontaneous|applause|cheer(?:s|ing)|laugh(?:s|ing|ter)|hum(?:s|ming)|whistl(?:es|ing)|harmony|speaking in tongues)$`);

const BRACKET = /[([{]([^()[\]{}]*)[)\]}]/g, PAUSE = /[,;:.!?…–—\n]+|\s-+\s/;
const EXTRA = '(?:yes|lord|and|so|for|cause|that|but|just|well|i said|say)', extraBefore = new RegExp(`^(?:${EXTRA} )+`), onlyExtra = new RegExp(`^(?:${EXTRA}(?: |$))+$`);
/** "Yes, You are worthy, oh" and "worthy worthy" are an echo of "You are worthy" too. */
function echoed(piece) {
  let words = piece.replace(extraBefore, '').split(' ');
  while (words.length > 1 && anySounds.test(words[0])) words.shift();
  while (words.length > 1 && anySounds.test(words[words.length - 1])) words.pop();
  for (let size = 1; size <= words.length / 2; size++) {
    if (words.length % size === 0 && words.every((word, i) => word === words[i % size])) words = words.slice(0, size);
  }
  return words.join(' ');
}
/** Whether nobody would miss what is in these brackets: an echo of what is sung, a shout, a sound. */
function isAdLib(inside, line, song, last) {
  const pieces = inside.split(PAUSE).map(wordsOf).filter(Boolean);
  const goes = piece => {
    const words = echoed(piece);
    if (anySounds.test(piece) || shout.test(piece) || isMark(piece) || (last && direction.test(piece)) || line.includes(` ${words} `)) return true;
    // One word can belong to its line, as in "Lord (God) Almighty".
    return (last || words.includes(' ')) && song.some(text => text.includes(` ${words} `));
  };
  return !pieces.length || (pieces.some(goes) && pieces.every(piece => goes(piece) || onlyExtra.test(piece)));
}

/** A line without the "oh, yeah" around its words. */
function withoutSounds(line) {
  const parts = line.split(' '), endsIn = part => /[,;:.!?…–—-]$/.test(part);
  const soundsOf = part => /[()[\]{}]/.test(part) || !sounds.test(wordsOf(part)) ? [] : wordsOf(part).split(' ');
  const cut = (at, step) => {
    const found = [];
    while (parts[at] !== undefined && (soundsOf(parts[at]).length || (found.length && /^[–—-]+$/.test(parts[at])))) { found.push(...soundsOf(parts[at])); at += step; }
    return { found, at };
  };
  const { found: after, at: last } = cut(parts.length - 1, -1);
  // Twi and Nigerian English end a line with a single "oh". After a comma it is an ad-lib, and "yeah" always is.
  const ends = after.length > 0 && last >= 0
    && (endsIn(parts[last]) || after.length > 1 || (cry.test(after[0]) && !/^(?:say|sing|shout|cry)$/.test(wordsOf(parts[last]))));
  const { found: before, at: first } = cut(0, 1), pause = first > 0 && endsIn(parts[first - 1]);
  // "Oh, how I love Jesus" keeps its "Oh". In "Oh oh oh how I love" the last one belongs to the words.
  const begins = first < parts.length && (before.length > 1 || (pause && cry.test(before[0] ?? '')));
  if (!ends && !begins) return line;
  const from = !begins ? 0 : !pause && oh.test(wordsOf(parts[first - 1])) ? first - 1 : first;
  let text = parts.slice(from, ends ? last + 1 : undefined).join(' ');
  if (ends) text = text.replace(/[\s,;:–—-]+$/, '');
  return begins && /^[^\p{L}]*\p{Lu}/u.test(line) ? text.replace(/\p{L}/u, letter => letter.toUpperCase()) : text;
}

/** The melody of a part that has no words, however long somebody wrote its "ooooh". */
const tuneOf = lines => lines.length && lines.every(isWordless)
  ? wordsOf(lines.join(' ')).replace(/(\p{L})\1+/gu, '$1').split(' ').filter((word, i, words) => word !== words[i - 1]).join(' ') : '';

/** With such a name, a part without words belongs to the song. */
const namedMelody = /\b(?:chorus|hook|refrain|bridge|vamp|tag)\b/;

/** The parts of a song as lists of lines, without what the artist only calls out, echoes or hums. A part can end up
 * without lines. A melody without words stays where its name says so, and where the song comes back to it: `hooks` are
 * those parts, and they need a name that says so, because the other times go. `keep` tells which parts must not end up empty. */
export function withoutAdLibs(parts, { names = [], title = '', keep = () => false } = {}) {
  const bare = lines => lines.map(line => wordsOf(line.replace(BRACKET, ' '))).filter(Boolean).join(' ');
  const called = parts.map((_, p) => wordsOf(names[p] ?? '')), isSpoken = called.map(name => spokenPart.test(name));
  const song = parts.map((lines, p) => isSpoken[p] ? '' : ` ${bare(lines)} `);
  const tunes = parts.map(tuneOf), length = p => wordsOf(parts[p].join(' ')).split(' ').length;
  const hooks = [...new Set(tunes)].filter(Boolean).flatMap(tune => {
    // "Ooh ooh" twice is no melody yet.
    const times = parts.flatMap((_, p) => tunes[p] === tune && length(p) > 3 ? [p] : []);
    if (times.length < 2 || times.some(p => namedMelody.test(called[p]))) return [];
    // Its first place, unless that one only hints at it.
    const longest = Math.max(...times.map(length));
    return times.filter(p => length(p) * 2 >= longest).slice(0, 1);
  });
  let adLibs = 0;
  function sungIn(line, taken) {
    let text = line.replace(BRACKET, (bracket, inside, at) => {
      if (!isAdLib(inside, ` ${bare([line])} `, song, !wordsOf(line.slice(at + bracket.length)))) return bracket;
      taken.push(bracket);
      return ' ';
    });
    if (text !== line) text = text.replace(/\s+/g, ' ').replace(/ (?=[,;:.!?])/g, '').replace(/^[\s,;:.–—-]+|[\s–—-]+$/g, '');
    const words = wordsOf(text), isShout = shout.test(words) && !` ${wordsOf(title)} `.includes(` ${words} `);
    if (words && (isShout || isWordless(text) || spokenLine.test(text))) { taken.push(text); return ''; }
    const sung = withoutSounds(text);
    if (sung !== text) taken.push(text);
    return words ? sung : '';
  }
  const result = parts.map((lines, p) => {
    const taken = [];
    if (!lines.length || hooks.includes(p) || (tunes[p] && namedMelody.test(called[p]))) return [...lines];
    const sung = tunes[p] || isSpoken[p] ? [] : lines.map(line => sungIn(line, taken)).filter(Boolean);
    if (!sung.length && keep(p)) return [...lines];
    adLibs += taken.length || (sung.length ? 0 : 1);
    return sung;
  });
  return result.some(lines => lines.length) ? { parts: result, adLibs, hooks } : { parts: parts.map(lines => [...lines]), adLibs: 0, hooks: [] };
}
