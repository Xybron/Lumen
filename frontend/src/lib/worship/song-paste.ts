import type { SongSection } from '../../../../shared/worship';

// Only a whole heading line is metadata. A word like "chorus" in a lyric
// and brackets within a sung line stay in the text.
const namedHeading = /^((?:verse|chorus|pre[- ]?chorus|bridge|refrain|intro|outro|interlude|tag)(?:\s+\d+)?):?$/i;
function headingLabel(line: string): string | undefined {
  const bracketed = line.match(/^\[((?:\\.|[^\\\]])+)\]$/);
  if (bracketed) {
    const label = bracketed[1].replace(/\\([\\\]nr])/g, (_, char: string) => char === 'n' ? '\n' : char === 'r' ? '\r' : char).trim();
    if (label && label.length <= 80) return label;
  }
  return line.match(namedHeading)?.[1];
}

function needsLiteralLine(line: string): boolean {
  return !line || line !== line.trim() || line.startsWith('\\') || headingLabel(line) !== undefined;
}

// Reopening a song must preserve its boundaries and names. A leading backslash
// protects a lyric that looks like a heading or separator from being re-parsed.
export function formatSongLyrics(sections: readonly SongSection[]): string {
  return sections.map(section => {
    const label = section.label.replace(/\\/g, '\\\\').replace(/\]/g, '\\]').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    const text = section.text.split(/\r\n?|\n/).map(line => needsLiteralLine(line) ? `\\${line}` : line).join('\n');
    return label ? `[${label}]\n${text}` : text;
  }).join('\n\n');
}

export function newSongSectionId(): string {
  // getRandomValues is also available when a station is opened over LAN HTTP.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

// A name edited in the preview belongs to its section, even if a verse
// is inserted above it. Match duplicate refrains in their original order.
function keepIds(sections: SongSection[], previous: readonly SongSection[]) {
  const used = new Set<string>();
  function match(key: (section: SongSection) => string) {
    const groups = new Map<string, string[]>();
    for (let i = previous.length - 1; i >= 0; i--) {
      const section = previous[i];
      if (used.has(section.id)) continue;
      const value = key(section), matches = groups.get(value);
      if (matches) matches.push(section.id);
      else groups.set(value, [section.id]);
    }
    for (const section of sections) {
      if (section.id) continue;
      const id = groups.get(key(section))?.pop();
      if (id) { section.id = id; used.add(id); }
    }
  }
  if (previous.length) {
    match(section => JSON.stringify([section.label, section.text]));
    match(section => section.text);
  }
  sections.forEach((section, i) => {
    const sameSlot = sections.length === previous.length && previous[i];
    if (!section.id && sameSlot && !used.has(sameSlot.id)) section.id = sameSlot.id;
  });
}

/** The verses of a pasted text: a blank line or a heading begins the next one. */
export function splitSongLyrics(text: string, previous: readonly SongSection[] = []): SongSection[] {
  const verses: SongSection[] = [];
  let lines: string[] = [], label = '', hasLyrics = false;
  function finish() {
    if (lines.length) verses.push({ id: '', label, text: lines.join('\n') });
    lines = [];
  }
  for (const raw of text.split(/\r\n?|\n/)) {
    if (raw.startsWith('\\') && needsLiteralLine(raw.slice(1))) {
      lines.push(raw.slice(1));
      hasLyrics = true;
      continue;
    }
    const line = raw.trim();
    if (!line) {
      finish();
      if (hasLyrics) label = '';
      hasLyrics = false;
      continue;
    }
    const heading = headingLabel(line);
    if (heading !== undefined) {
      finish();
      label = heading;
      hasLyrics = false;
      continue;
    }
    lines.push(line);
    hasLyrics = true;
  }
  finish();
  keepIds(verses, previous);
  for (const verse of verses) verse.id ||= newSongSectionId();
  return verses;
}

// A line on its own carries the id of its verse: verse--1a2b3c4d. Ids go wherever a song goes,
// also into an export or an older Lumen, so the verses can always be put together again.
const lineId = (verse: string) => `${verse}--${newSongSectionId().slice(0, 8)}`;
const verseOf = (line: SongSection) => line.id.match(/^(.+)--[0-9a-f]{8}$/)?.[1];
/** Lumen 1.1.35 and older left only the name of the verse on its lines. */
function sameVerse(line: SongSection, next: SongSection): boolean {
  const verse = verseOf(line);
  return verse === verseOf(next) && (verse !== undefined || (!!line.label && line.label === next.label));
}

/** Every line of the verses as a section of its own. */
export function cutSongLines(verses: readonly SongSection[], previous: readonly SongSection[] = []): SongSection[] {
  const cut = verses.map(({ label, text }) => text.split('\n').filter(line => line.trim()).map(line => ({ id: '', label, text: line })));
  const lines = cut.flat();
  keepIds(lines, previous);
  let before: SongSection | undefined;
  cut.forEach((own, i) => {
    const whole = verses[i].id.length > 70 ? newSongSectionId() : verses[i].id;
    const known = own.find(line => line.id), verse = known ? verseOf(known) : whole;
    for (const line of own) line.id ||= verse ? lineId(verse) : newSongSectionId();
    // After a change by hand, ids can put a line into the wrong verse. Then its verse gives it a new one.
    if (!own.every((line, at) => at ? sameVerse(own[at - 1], line) : !before || !sameVerse(before, line))) {
      const taken = lines.some(line => !own.includes(line) && verseOf(line) === whole), fresh = taken ? newSongSectionId() : whole;
      for (const line of own) if (verseOf(line) !== fresh) line.id = lineId(fresh);
    }
    before = own.at(-1) ?? before;
  });
  return lines;
}

/** The verses of a song that was saved line by line, each with its lines. Nothing when its sections are the verses. */
export function joinSongLines(sections: readonly SongSection[]): { verse: SongSection; lines: SongSection[] }[] | undefined {
  if (sections.some(section => /[\r\n]/.test(section.text))) return;
  const groups: SongSection[][] = [], used = new Set<string>();
  for (const section of sections) {
    const group = groups.at(-1);
    if (group && sameVerse(group[group.length - 1], section)) group.push(section);
    else groups.push([section]);
  }
  if (groups.length === sections.length) return;
  return groups.map(lines => {
    const known = verseOf(lines[0]) ?? lines[0].id, id = used.has(known) ? newSongSectionId() : known;
    used.add(id);
    // One line may have been given a name of its own. The verse has the name of most of its lines.
    const names = new Map<string, number>();
    for (const { label } of lines) names.set(label, (names.get(label) ?? 0) + 1);
    const label = [...names].reduce((most, name) => name[1] >= most[1] ? name : most)[0];
    return { verse: { id, label, text: lines.map(line => line.text).join('\n') }, lines };
  });
}
