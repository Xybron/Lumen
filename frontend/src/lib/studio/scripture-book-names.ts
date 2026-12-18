// Standard short forms (SBL style), kept readable for a congregation: books of
// five letters or fewer stay whole, and James and Philemon use familiar forms.
const SHORT_BOOKS: Record<string, string> = {
  genesis: 'Gen', exodus: 'Exod', leviticus: 'Lev', numbers: 'Num', deuteronomy: 'Deut', joshua: 'Josh', judges: 'Judg',
  '1 samuel': '1 Sam', '2 samuel': '2 Sam', '1 kings': '1 Kgs', '2 kings': '2 Kgs', '1 chronicles': '1 Chr', '2 chronicles': '2 Chr',
  nehemiah: 'Neh', esther: 'Esth', psalms: 'Ps', psalm: 'Ps', proverbs: 'Prov', ecclesiastes: 'Eccl',
  'song of solomon': 'Song', 'song of songs': 'Song', isaiah: 'Isa', jeremiah: 'Jer', lamentations: 'Lam', ezekiel: 'Ezek',
  daniel: 'Dan', hosea: 'Hos', obadiah: 'Obad', micah: 'Mic', nahum: 'Nah', habakkuk: 'Hab', zephaniah: 'Zeph',
  haggai: 'Hag', zechariah: 'Zech', malachi: 'Mal', matthew: 'Matt', romans: 'Rom', '1 corinthians': '1 Cor',
  '2 corinthians': '2 Cor', galatians: 'Gal', ephesians: 'Eph', philippians: 'Phil', colossians: 'Col',
  '1 thessalonians': '1 Thess', '2 thessalonians': '2 Thess', '1 timothy': '1 Tim', '2 timothy': '2 Tim',
  philemon: 'Philem', hebrews: 'Heb', '1 peter': '1 Pet', '2 peter': '2 Pet', revelation: 'Rev',
};

/** A book the list does not know (another language, a typed cue) stays as written. */
export function shortBookName(book: string) {
  return SHORT_BOOKS[book.trim().replace(/\s+/gu, ' ').toLowerCase()] ?? book;
}

/** Keep a numbered book's ordinal on the same line as its name: “1 Samuel”, never “1 / Samuel”. */
export function keepBookTogether(book: string) {
  return book.replace(/^([1-3])\s+/u, '$1 ');
}
