import { QUOTE_CONNECTORS, QUOTE_NEGATIONS } from './scripture-quote-evidence.js';

// General English retrieval normalization only. These keys never authorize an
// automatic quotation or replace the words retained in the live transcript.
const STOP = new Set([...QUOTE_CONNECTORS, ...QUOTE_NEGATIONS,
  'said','says','say','saying','tell','told','let','now','today','church','amen','hallelujah','bible','scripture','scriptures','read','know','want','thing','things','something','somebody','someone','well','really','like','just','come','came','go','get','got','put','going','always','often','sometimes','actually','already',
  'over','under','about','out','into','up','down','again','own','same','such','anyone','anything','why','how','what','some','more','most','other','ever','only','once','too','very','here','because','first',
]);
const IRREGULAR: Record<string, string> = {
  sank:'sink',sunk:'sink',sinking:'sink',dead:'die',died:'die',dying:'die',dies:'die',
  took:'take',taken:'take',spoke:'speak',spoken:'speak',saw:'see',seen:'see',seeing:'see',made:'make',lying:'lie',
  gave:'give',given:'give',grew:'grow',grown:'grow',fell:'fall',fallen:'fall',
  flew:'fly',flown:'fly',flies:'fly',slain:'slay',slew:'slay',
  children:'child',men:'man',women:'woman',feet:'foot',teeth:'tooth',
  heard:'hear',ran:'run',went:'go',gone:'go',brought:'bring',bought:'buy',caught:'catch',
  taught:'teach',thought:'think',fought:'fight',sought:'seek',found:'find',
  left:'leave',kept:'keep',held:'hold',stood:'stand',sat:'sit',lain:'lie',lay:'lie',
  rose:'rise',risen:'rise',arose:'arise',arisen:'arise',knew:'know',known:'know',
  wrote:'write',written:'write',rode:'ride',ridden:'ride',ate:'eat',eaten:'eat',
  drank:'drink',drunk:'drink',broke:'break',broken:'break',woke:'wake',woken:'wake',
  chose:'choose',chosen:'choose',drove:'drive',driven:'drive',wore:'wear',worn:'wear',
  bore:'bear',borne:'bear',began:'begin',begun:'begin',hid:'hide',hidden:'hide',
  lost:'lose',sent:'send',spent:'spend',built:'build',led:'lead',
  tied:'tie',ties:'tie',tying:'tie',lied:'lie',lies:'lie',used:'use',uses:'use',using:'use',
};
const SMALL = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const TENS = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const NUMBER_WORDS = new Map([...SMALL.map((word, number) => [word, number] as const), ...TENS.flatMap((word, number) => word ? [[word, number * 10] as const] : [])]);
const SCALES: Record<string, number> = { thousand: 1000, million: 1000000, billion: 1000000000 };
const MAX_NUMBER = 999999999999;
type Token = { word: string; start: number; end: number };
type NumberPart = { value: number; end: number };

function regularStem(word: string) {
  let root = word;
  const undouble = (value: string) => value.length > 3 ? value.replace(/([bdgmnprt])\1$/, '$1') : value;
  if (root.length > 5 && /(?:eth|est)$/.test(root)) root = root.slice(0, -3);
  else if (root.length > 4 && root.endsWith('ies')) root = root.slice(0, -3) + 'y';
  else if (root.length > 4 && root.endsWith('ied')) root = root.slice(0, -3) + 'y';
  else if (root.length > 5 && root.endsWith('ing')) root = undouble(root.slice(0, -3));
  else if (root.length > 4 && root.endsWith('ed')) root = undouble(root.slice(0, -2));
  else if (root.length > 4 && root.endsWith('s') && !/(?:ss|ous|is|us)$/.test(root)) root = root.slice(0, -1);
  if (root.length >= 4 && root.endsWith('e')) root = root.slice(0, -1);
  return root.length >= 3 ? root : word;
}
// Canonical keys are fixed points. For example, an irregular word must pass
// through the same regular normalization as its base (gave/give -> giv).
const canonical = new Map<string, string>();
for (const [word, base] of Object.entries(IRREGULAR)) {
  const key = regularStem(base);
  canonical.set(word, key); canonical.set(base, key); canonical.set(key, key);
}
export function normalizePassageWord(word: string) {
  word = word.toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(word)) return word.replace(/^0+(?=\d)/, '').replace(/\.0+$/, '');
  const number = NUMBER_WORDS.get(word);
  if (number !== undefined) return String(number);
  const known = canonical.get(word);
  if (known) return known;
  let root = regularStem(word);
  // Usually one pass is sufficient. A bounded fixed point keeps already
  // normalized keys consistent when they pass through query-form generation.
  for (let i = 0; i < 3; i++) {
    const next = regularStem(root);
    if (next === root) break;
    root = next;
  }
  return root;
}
export const isPassageNumber = (word: string) => /^\d+(?:\.\d+)?$/.test(word);
const irregularForms = new Map<string, Set<string>>();
for (const [word, base] of Object.entries(IRREGULAR)) {
  const key = normalizePassageWord(base), forms = irregularForms.get(key) ?? new Set<string>();
  forms.add(word); forms.add(base); irregularForms.set(key, forms);
}

function readNumber(tokens: Token[], start: number, text: string): NumberPart | null {
  const connected = (left: number, right: number) => right < tokens.length && /^[\s-]*$/.test(text.slice(tokens[left].end, tokens[right].start));
  const belowHundred = (at: number): NumberPart | null => {
    const token = tokens[at]; if (!token) return null;
    const digit = /^\d+$/.test(token.word) ? Number(token.word) : undefined;
    const value = digit ?? NUMBER_WORDS.get(token.word);
    if (value === undefined || value > MAX_NUMBER) return null;
    let end = at + 1, result = value;
    const unit = NUMBER_WORDS.get(tokens[end]?.word);
    if (digit === undefined && value >= 20 && value < 100 && unit !== undefined && unit > 0 && unit < 10 && connected(at, end)) {
      result += unit; end++;
    }
    return { value: result, end };
  };
  const group = (at: number): NumberPart | null => {
    let part = tokens[at]?.word === 'hundred' ? { value: 100, end: at + 1 } : belowHundred(at);
    if (!part) return null;
    if (part.value > 0 && part.value < 10 && tokens[part.end]?.word === 'hundred' && connected(part.end - 1, part.end))
      part = { value: part.value * 100, end: part.end + 1 };
    if (part.value >= 100 && part.value < 1000 && part.value % 100 === 0) {
      let next = part.end;
      if (tokens[next]?.word === 'and' && connected(next - 1, next) && connected(next, next + 1)) next++;
      const tail = belowHundred(next);
      if (tail && tail.value > 0 && tail.value < 100 && connected(next - 1, next)) part = { value: part.value + tail.value, end: tail.end };
    }
    return part;
  };
  let part = group(start);
  if (!part && SCALES[tokens[start]?.word]) part = { value: 1, end: start };
  if (!part) return null;
  let total = 0, previousScale = Infinity, end = part.end;
  for (let iteration = 0; iteration < 8; iteration++) {
    const scale = SCALES[tokens[part.end]?.word];
    if (scale && scale >= previousScale) return { value: total, end };
    if (!scale || part.end > start && !connected(part.end - 1, part.end)) {
      if (total + part.value > MAX_NUMBER) return null;
      return { value: total + part.value, end: part.end };
    }
    total += part.value * scale;
    if (total > MAX_NUMBER) return null;
    previousScale = scale; end = part.end + 1;
    let next = end;
    if (tokens[next]?.word === 'and' && connected(next - 1, next) && connected(next, next + 1)) next++;
    const tail = group(next);
    if (!tail || !connected(next - 1, next) || tail.value >= scale) return { value: total, end };
    part = tail;
  }
  return { value: total, end };
}

export function normalizePassageWords(text: string): string[] {
  text = text.slice(0, 12000).toLowerCase();
  const matches = [...text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|[a-z]+/g)].slice(0, 512);
  const tokens: Token[] = matches.map(match => ({ word: match[0].replace(/,/g, ''), start: match.index!, end: match.index! + match[0].length }));
  const result: string[] = [];
  for (let index = 0; index < tokens.length && result.length < 384; index++) {
    const word = tokens[index].word;
    // Pronoun one in "the one who called" carries no count. A bare cardinal,
    // "one child", and compound numbers still retain numeric evidence.
    if (word === 'one' && (/^(?:who|whom|whose|which|that|of)$/.test(tokens[index + 1]?.word ?? '')
      || /^(?:the|this|that)$/.test(tokens[index - 1]?.word ?? '') && (!tokens[index + 1] || /^(?:is|was|has|had|will|would)$/.test(tokens[index + 1].word)))) continue;
    // Ordinary words cannot begin a cardinal. Avoid constructing the number
    // parser's helpers for each one; accepted number starts keep its grammar.
    const number = NUMBER_WORDS.has(word) || /^\d+$/.test(word) || word === 'hundred' || SCALES[word]
      ? readNumber(tokens, index, text) : null;
    if (number) { result.push(String(number.value)); index = number.end - 1; continue; }
    if (isPassageNumber(word)) { result.push(normalizePassageWord(word)); continue; }
    if (STOP.has(word) || word.length < 3) continue;
    result.push(normalizePassageWord(word));
  }
  return result;
}

function numberWords(value: number, and: boolean): string {
  if (value < 20) return SMALL[value];
  if (value < 100) return TENS[Math.floor(value / 10)] + (value % 10 ? ` ${SMALL[value % 10]}` : '');
  if (value < 1000) return `${SMALL[Math.floor(value / 100)]} hundred${value % 100 ? `${and ? ' and' : ''} ${numberWords(value % 100, and)}` : ''}`;
  for (const [name, scale] of [['billion', 1000000000], ['million', 1000000], ['thousand', 1000]] as const) if (value >= scale)
    return `${numberWords(Math.floor(value / scale), and)} ${name}${value % scale ? `${and && value % scale < 100 ? ' and' : ''} ${numberWords(value % scale, and)}` : ''}`;
  return String(value);
}
export function passageWordForms(key: string): string[] {
  key = normalizePassageWord(key);
  const forms = new Set([key]);
  if (/^\d+$/.test(key) && Number(key) <= MAX_NUMBER) {
    const value = Number(key);
    for (const withAnd of [false, true]) {
      const words = numberWords(value, withAnd); forms.add(words);
      if (words.startsWith('one hundred') || words === 'one thousand') {
        forms.add(words.replace(/^one /, 'a ')); forms.add(words.replace(/^one /, 'an '));
      }
    }
    if ([100,1000,1000000,1000000000].includes(value)) forms.add(value === 100 ? 'hundred' : Object.keys(SCALES).find(name => SCALES[name] === value)!);
    for (const [name, scale] of Object.entries(SCALES)) if (value >= scale && value % scale === 0 && value / scale < 1000)
      forms.add(`${value / scale} ${name}`);
    if (value >= 1000) forms.add(key.replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
  } else if (isPassageNumber(key)) {
    forms.add(key.replace('.', ' '));
  } else {
    for (const word of irregularForms.get(key) ?? []) forms.add(word);
    // A y/ie spelling change is not covered by the normalized-key prefix.
    if (/[^aeiou]y$/.test(key) && key.length >= 3) {
      forms.add(key.slice(0, -1) + 'ies'); forms.add(key.slice(0, -1) + 'ied');
    }
  }
  return [...forms].slice(0, 12);
}
