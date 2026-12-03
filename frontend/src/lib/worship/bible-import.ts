/** File review for the importer. The station validates again before committing. */
export const MAX_BIBLE_FILE_BYTES = 20 * 1024 * 1024;
export interface BibleImportFile {
  version: { id: string; name: string; language: string; attribution: string };
  verses: { book: number; chapter: number; verse: number; endVerse?: number; text: string }[];
}
export interface BibleImportReview { input: BibleImportFile; verseCount: number; bookCount: number }

export function reviewBibleFile(text: string): BibleImportReview {
  let raw: any;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('This file is not valid JSON. Choose a Bible JSON file, or check the file format guide below.'); }
  const version = raw?.version;
  if (!version || typeof version !== 'object' || Array.isArray(version)) throw new Error('This file needs translation details and a list of verses. Check the file format guide below.');
  if (typeof version.id !== 'string' || !/^[\w-]{1,80}$/.test(version.id)) throw new Error('The translation ID must use 1–80 letters, numbers, underscores or hyphens, for example NIV.');
  if (typeof version.name !== 'string' || !version.name.trim() || version.name.trim().length > 160) throw new Error('Add a translation name of up to 160 characters in version.name.');
  if (typeof version.attribution !== 'string' || !version.attribution.trim() || version.attribution.trim().length > 1500) throw new Error('Add publisher or source credit in version.attribution (up to 1,500 characters).');
  const language = version.language === undefined ? 'en' : version.language;
  if (typeof language !== 'string' || language.length < 2 || language.length > 20) throw new Error('Use a language code in version.language, for example en for English.');
  if (!Array.isArray(raw.verses) || !raw.verses.length) throw new Error('There are no verses to import. Add the authorised verse text to the file first.');
  if (raw.verses.length > 40000) throw new Error('A Bible file can contain up to 40,000 verse entries.');
  const books = new Set<number>(), references = new Set<string>();
  const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
  const verses = raw.verses.map((value: any, index: number) => {
    if (!value || !integer(value.book, 66) || !integer(value.chapter, 150) || !integer(value.verse, 200)) throw new Error(`Verse entry ${index + 1} has an invalid reference. Use book 1–66, chapter 1–150 and verse 1–200.`);
    const endVerse = value.endVerse === undefined ? value.verse : value.endVerse;
    if (!integer(endVerse, 200) || endVerse < value.verse || endVerse - value.verse > 11) throw new Error(`Verse entry ${index + 1} has an invalid range. Each entry can cover 1–12 consecutive verses.`);
    if (typeof value.text !== 'string' || !value.text.trim() || value.text.trim().length > 12000) throw new Error(`Verse entry ${index + 1} needs text between 1 and 12,000 characters.`);
    for (let number = value.verse; number <= endVerse; number++) {
      const key = `${value.book}:${value.chapter}:${number}`;
      if (references.has(key)) throw new Error(`The file repeats or overlaps book ${value.book}, chapter ${value.chapter}, verse ${number}. Keep each verse once, then choose the corrected file.`);
      references.add(key);
    }
    books.add(value.book);
    return { book: value.book as number, chapter: value.chapter as number, verse: value.verse as number, ...(value.endVerse !== undefined ? { endVerse } : {}), text: value.text.trim() as string };
  });
  return { input: { version: { id: version.id.toUpperCase(), name: version.name.trim(), language, attribution: version.attribution.trim() }, verses }, verseCount: references.size, bookCount: books.size };
}
