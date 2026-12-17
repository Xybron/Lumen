import { foldText, queryWords, rateWord, textTokens, wordExpansions, type QueryWord } from './search-text.js';

// Words people add to an online song search that are never part of a title.
const NOISE = new Set(['lyrics', 'lyric', 'chords', 'video', 'audio', 'mp3', 'official', 'karaoke']);
const NOISE_SUFFIX = new RegExp(`(?:\\s+(?:${[...NOISE].join('|')}))+\\s*$`, 'i');

/** The typed query without trailing words such as "lyrics" or "chords". */
export function catalogueQuery(query: string) {
  const trimmed = query.trim(), cleaned = trimmed.replace(NOISE_SUFFIX, '').trim();
  return cleaned || trimmed;
}
export function catalogueWords(query: string): QueryWord[] { return queryWords(catalogueQuery(query).slice(0, 200)).slice(0, 24); }

/** A recording's title without its arrangement or bracketed subtitle:
 * "Oceans (Where Feet May Fail)" and "Way Maker - Live" are Oceans and Way Maker. */
export function baseTitle(title: string) {
  return title.replace(/\s*[([].*$/, '').replace(/\s+[-–—]\s+.*$/, '').trim() || title.trim();
}
/** The same song recorded again: live, remastered, acoustic or radio versions. */
export function recordingTitle(title: string) {
  return title.replace(/\s*[([](?:[^)\]]*\b)?(?:live|remaster(?:ed)?|acoustic|radio|feat\.?|ft\.?|version|edit|single|mono|stereo)\b.*$/i, '')
    .replace(/\s+[-–—]\s+(?:live|remaster(?:ed)?|acoustic|radio|single|version|edit)\b.*$/i, '').trim() || title.trim();
}

const compact = (value: string) => foldText(value).replace(/[^\p{L}\p{N}]/gu, '');
/** Letter-pair similarity from 0 to 1, for titles typed with words run
 * together or badly misspelled: "waymaker" and "Way Maker" are identical. */
export function similarity(left: string, right: string) {
  const pairs = (value: string) => { const letters = Array.from(compact(value)), counts = new Map<string, number>(); for (let at = 0; at + 1 < letters.length; at++) { const pair = letters[at] + letters[at + 1]; counts.set(pair, (counts.get(pair) ?? 0) + 1); } return counts; };
  const a = pairs(left), b = pairs(right);
  let shared = 0, total = 0;
  for (const count of a.values()) total += count;
  for (const [pair, count] of b) { total += count; shared += Math.min(count, a.get(pair) ?? 0); }
  return total ? (2 * shared) / total : 0;
}

export interface FieldMatch { found: number; quality: number; phrase: boolean; leading: boolean; exact: boolean }

/** Forgiving word matching against catalogue titles, artists and lyrics, with
 * one memo per search: typos, sound-alikes, contractions and an unfinished last word. */
export class CatalogueMatcher {
  private memo = new Map<string, number>();
  private rate(word: QueryWord, unfinished: boolean, token: string) {
    const key = `${unfinished ? 1 : 0}${word.forms[0]}\u0000${token}`;
    let quality = this.memo.get(key);
    if (quality !== undefined) return quality;
    quality = 0;
    for (const form of word.forms) {
      if (form === token) { quality = 1; break; }
      // Even one typed letter may begin the last word: "goodness of g".
      if (unfinished && token.startsWith(form)) quality = Math.max(quality, 0.86 + 0.1 * (form.length / token.length));
      const rated = rateWord(form, token, { prefix: unfinished, typos: !word.exactOnly && !word.numeric });
      if (rated) quality = Math.max(quality, rated.quality);
      for (const expansion of wordExpansions(form)) if (expansion.length === 1 && expansion[0] === token) quality = Math.max(quality, 0.95);
    }
    this.memo.set(key, quality);
    return quality;
  }
  /** Where typed words occur in one field, in typed order where possible. */
  match(words: QueryWord[], text: string, unfinished = true): FieldMatch {
    const tokens = textTokens(text.slice(0, 600)), length = tokens.length ? tokens[tokens.length - 1].position + 1 : 0;
    let found = 0, total = 0, previous = -1, first = -1, phrase = words.length > 0;
    // Each typed word needs its own title word: "goodness of g" is not Goodness Of Mercy.
    const used = new Set<number>();
    words.forEach((word, index) => {
      const last = unfinished && index === words.length - 1;
      let best = 0, at = -1;
      for (const token of tokens) {
        if (used.has(token.position)) continue;
        const quality = this.rate(word, last, token.value);
        if (quality > best || (quality > 0 && quality === best && at <= previous && token.position > previous)) { best = quality; at = token.position; }
      }
      if (!best) { phrase = false; return; }
      found++; total += best; used.add(at);
      if (index === 0) first = at; else if (at !== previous + 1) phrase = false;
      previous = at;
    });
    const leading = phrase && first === 0;
    return { found, quality: total / Math.max(1, words.length), phrase, leading, exact: leading && length === words.length };
  }
  /** Share of typed words found anywhere in a long text such as lyrics. */
  coverage(words: QueryWord[], text: string, unfinished = true) {
    if (!words.length) return 0;
    const tokens = [...new Set(textTokens(text.slice(0, 12_000)).map(token => token.value))];
    let total = 0;
    words.forEach((word, index) => {
      let best = 0;
      for (const token of tokens) { best = Math.max(best, this.rate(word, unfinished && index === words.length - 1, token)); if (best === 1) break; }
      total += best ? 1 : 0;
    });
    return total / words.length;
  }
}
