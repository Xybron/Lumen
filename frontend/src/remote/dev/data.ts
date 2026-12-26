import type { RemoteCue, RemoteLogo, RemoteScene, RemoteSlide } from '../../../../shared/remote-control.js';

// A made-up church for looking at the screens. Verses are the King James Version's, and everything
// else was written for this page.

export const CHURCH: { name: string; logo: RemoteLogo } = { name: 'Grace Chapel', logo: { tile: '#12603c', image: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><path fill="#f4b13d" d="M8 42V18a14 14 0 0 1 28 0v24z"/><path fill="#fff" d="M20 11h4v7h7v4h-7v14h-4V22h-7v-4h7z"/></svg>')}` } };

/** What each scene looks like, and the channel it shows. */
export const PLACES: (RemoteScene & { look: string; channel?: string })[] = [
  { id: 'wide', name: 'Wide camera', background: '#1c1430', look: 'stage' },
  { id: 'preacher', name: 'Preacher', background: '#20222b', look: 'speaker' },
  { id: 'scripture', name: 'Scripture', background: '#14233a', look: 'scripture', channel: 'bible' },
  { id: 'lyrics', name: 'Lyrics', background: '#33204a', backgroundGradient: 'linear-gradient(160deg, #33204a, #14304a)', look: 'lyrics', channel: 'songs' },
  { id: 'notes', name: 'Sermon notes', background: '#1d2a26', look: 'notes', channel: 'sermon' },
  { id: 'welcome', name: 'Welcome', background: '#ffffff', look: 'white', channel: 'slides' },
  { id: 'band', name: 'Band', background: '#2b1620', look: 'band' },
];
const MORE = ['Walk-in loop', 'Baptism pool, left side with the lower third', 'الكتاب المقدس', 'Nnwom ne ayeyi', 'Choir', 'Children’s talk', 'Offering', 'Pastor and interpreter', 'Overflow room', 'Black'];
export const scenesFor = (count: number) => Array.from({ length: count }, (_, at) => PLACES[at] ?? { ...PLACES[at % 7], id: `scene-${at + 1}`, channel: undefined, name: MORE[(at - 7) % MORE.length] + (at > 16 ? ` ${Math.ceil((at - 6) / MORE.length)}` : '') });

const JOHN: Record<number, string> = {
  14: 'And as Moses lifted up the serpent in the wilderness, even so must the Son of man be lifted up:',
  15: 'That whosoever believeth in him should not perish, but have eternal life.',
  16: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
  17: 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.',
  18: 'He that believeth on him is not condemned: but he that believeth not is condemned already, because he hath not believed in the name of the only begotten Son of God.',
  19: 'And this is the condemnation, that light is come into the world, and men loved darkness rather than light, because their deeds were evil.',
  20: 'For every one that doeth evil hateth the light, neither cometh to the light, lest his deeds should be reproved.',
  21: 'But he that doeth truth cometh to the light, that his deeds may be made manifest, that they are wrought in God.',
};
export const VERSIONS = [{ id: 'KJV', name: 'King James Version' }, { id: 'TWI', name: 'Asante Twi' }, { id: 'ARA', name: 'العربية' }, { id: 'LONG', name: 'A study edition with a very long name, for looking at how it fits' }];
const OTHER: Record<string, (verse: number) => string> = {
  TWI: verse => `Yɛma mo akwaaba nnɛ. Momma yɛnto dwom, na yɛmmɔ Onyankopɔn din wɔ abrɔsan ne asase so. Ɛyɛ nkyekyɛm ${verse}.`,
  ARA: verse => `أهلا وسهلا بكم في كنيستنا اليوم. هيا نرنم معا بفرح وسلام. هذا هو العدد ${verse}.`,
  LONG: verse => `This is what stands in for verse ${verse} of a very long passage. `.repeat(verse % 5 === 0 ? 9 : 3).trim(),
};
export const BOOKS: Record<number, { name: string; chapters: number[] }> = { 43: { name: 'John', chapters: [51, 25, 36, 54, 47] }, 9: { name: '1 Samuel', chapters: [28, 36, 21] } };
export function verse(versionId: string, book: number, chapter: number, at: number, endVerse?: number): RemoteCue {
  const one = (number: number) => OTHER[versionId]?.(number) ?? (book === 43 && chapter === 3 && JOHN[number] || `These words stand in for verse ${number} of ${BOOKS[book].name} ${chapter}, which nobody needed for this page.`);
  const range = endVerse && endVerse > at ? endVerse : undefined, text = range ? Array.from({ length: range - at + 1 }, (_, by) => `${at + by} ${one(at + by)}`).join('\n\n') : one(at);
  return { title: `${BOOKS[book].name} ${chapter}:${at}${range ? `–${range}` : ''}`, text, selection: { kind: 'scripture', versionId, book, chapter, verse: at, ...(range && { endVerse: range }) } };
}

const parts = (...texts: [label: string, text: string][]) => texts.map(([label, text], at) => ({ id: `part-${at + 1}`, label, text }));
export const SONGS = [
  { id: 'morning', title: 'Every Morning New', sections: parts(['Verse 1', 'The night is over, the hills are bright,\nA door stands open to let in light.'], ['Chorus', 'Every morning new, every morning new,\nWe wake and we walk with you.'], ['Verse 2', 'The road is longer than we had planned,\nBut you go ahead with an open hand.'], ['Bridge', 'And we will sing, and we will sing,\nTill the whole house rings.'], ['Ending', 'Every morning new.']) },
  { id: 'river', title: 'River of Mercy', sections: parts(['Verse 1', 'Come to the water, whoever you are.'], ['Chorus', 'River of mercy, run through this town.']) },
  { id: 'twi', title: 'Yɛda Wo Ase', sections: parts(['Nkyekyɛm 1', 'Yɛda wo ase, yɛda wo ase,\nWo din yɛ fɛ dodo.'], ['Nnyesoɔ', 'Momma yɛnto dwom nnɛ,\nMomma yɛn ani nnye.']) },
  { id: 'arabic', title: 'نرنم معا بفرح', sections: parts(['Verse 1', 'هيا نرنم معا بفرح\nفي هذا الصباح الجديد']) },
  { id: 'long', title: 'A Song with a Title That Somebody Clearly Never Meant to Read on a Phone', sections: parts(['Verse 1', 'One line that goes on for much longer than any line in a song should, because somebody pasted the whole verse into it and never looked at it again.']) },
];
const slides = (id: string, ...texts: [title: string, text: string][]): RemoteSlide[] => texts.map(([title, text], at) => ({ id: `${id}-${at + 1}`, title, text }));
/** The station gives every slide of a note the note's own title. */
const note = (id: string, title: string, ...texts: string[]) => ({ id, title, slides: slides(id, ...texts.map((text): [string, string] => [title, text])) });
export const NOTES: { id: string; title: string; slides: RemoteSlide[] }[] = [
  note('faith', 'Walking by faith', 'John 3 · Sunday morning', 'Nobody sees the whole road\nOne step is enough for today.', 'Keep your eyes ahead\nLook at where you are going, not at the ground.\nThat is how a ploughman keeps his line straight.', 'Three questions\n1. What did I hear?\n2. What will I do?\n3. Who needs to know?', 'Whoever goes first makes the path for everyone behind, so take the one step you can see and leave the rest of the road to God.'),
  note('harvest', 'Harvest thanksgiving', 'Bring something you grew.', 'Who we give thanks for\nFarmers, drivers, cooks.'), note('welcome', 'A short welcome', 'We are glad you came. Sit where you like, and stay for coffee.'),
];
export const DECK: { id: string; title: string; slides: RemoteSlide[] }[] = [
  { id: 'before', title: 'Before the service', slides: slides('before', ['Welcome', 'We begin at ten.'], ['Phones', 'Please put them on silent.']) },
  { id: 'news', title: 'News', slides: [{ id: 'news-0', title: 'This week', text: '', heading: true }, ...slides('news', ['Prayer meeting', 'Wednesday at seven, in the small hall.'], ['Youth evening', 'Friday at six.'], ['Slide 3', 'A slide without a title of its own.']), { id: 'news-9', title: 'Later', text: '', heading: true }, ...slides('later', ['Church picnic', 'Bring a blanket and something to share.'])] },
];
