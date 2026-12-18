import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorshipLibrary } from '../src/worship-library.js';
import { ListeningSessions } from '../src/listening-session.js';
import { StreamingEvidenceGate } from '../src/streaming-scripture.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

async function createMultiEditionLibrary() {
  const dir = await testTempDir('lumen-suggestions-');
  const library = new WorshipLibrary(path.join(dir, 'worship.db'));

  const kjvVerses = [
    { book: 1, chapter: 1, verse: 26, text: 'And God said, Let us make man in our image, after our likeness: and let them have dominion over the fish of the sea, and over the fowl of the air.' },
    { book: 1, chapter: 1, verse: 28, text: 'And God blessed them, and God said unto them, Be fruitful, and multiply, and replenish the earth, and subdue it: and have dominion over the fish of the sea.' },
    { book: 1, chapter: 11, verse: 6, text: 'And the LORD said, Behold, the people is one, and they have all one language; and now nothing will be restrained from them, which they have imagined to do.' },
    { book: 18, chapter: 13, verse: 15, text: 'Though he slay me, yet will I trust in him: but I will maintain mine own ways before him.' },
    { book: 19, chapter: 30, verse: 5, text: 'For his anger endureth but a moment; in his favour is life: weeping may endure for a night, but joy cometh in the morning.' },
    { book: 19, chapter: 91, verse: 1, text: 'He that dwelleth in the secret place of the most High shall abide under the shadow of the Almighty.' },
    { book: 19, chapter: 91, verse: 2, text: 'I will say of the LORD, He is my refuge and my fortress: my God; in him will I trust.' },
    { book: 19, chapter: 91, verse: 3, text: 'Surely he shall deliver thee from the snare of the fowler, and from the noisome pestilence.' },
    { book: 19, chapter: 103, verse: 11, text: 'For as the heaven is high above the earth, so great is his mercy toward them that fear him.' },
    { book: 19, chapter: 103, verse: 12, text: 'As far as the east is from the west, so far hath he removed our transgressions from us.' },
    { book: 19, chapter: 145, verse: 13, text: 'Thy kingdom is an everlasting kingdom, and thy dominion endureth throughout all generations.' },
    { book: 20, chapter: 6, verse: 1, text: 'My son, if thou be surety for thy friend, if thou hast stricken thy hand with a stranger,' },
    { book: 20, chapter: 6, verse: 2, text: 'Thou art snared with the words of thy mouth, thou art taken with the words of thy mouth.' },
    { book: 20, chapter: 18, verse: 21, text: 'Death and life are in the power of the tongue: and they that love it shall eat the fruit thereof.' },
    { book: 23, chapter: 54, verse: 17, text: 'No weapon that is formed against thee shall prosper; and every tongue that shall rise against thee in judgment thou shalt condemn.' },
    { book: 24, chapter: 29, verse: 11, text: 'For I know the thoughts that I think toward you, saith the LORD, thoughts of peace, and not of evil, to give you an expected end.' },
    { book: 38, chapter: 4, verse: 6, text: 'Then he answered and spake unto me, saying, This is the word of the LORD unto Zerubbabel, saying, Not by might, nor by power, but by my spirit, saith the LORD of hosts.' },
    { book: 40, chapter: 8, verse: 27, text: 'But the men marvelled, saying, What manner of man is this, that even the winds and the sea obey him!' },
    { book: 41, chapter: 11, verse: 23, text: 'For verily I say unto you, That whosoever shall say unto this mountain, Be thou removed, and shall not doubt in his heart, he shall have whatsoever he saith.' },
    { book: 42, chapter: 10, verse: 19, text: 'Behold, I give unto you power to tread on serpents and scorpions, and over all the power of the enemy: and nothing shall by any means hurt you.' },
    { book: 43, chapter: 3, verse: 16, text: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' },
    { book: 45, chapter: 5, verse: 8, text: 'But God commendeth his love toward us, in that, while we were yet sinners, Christ died for us.' },
    { book: 45, chapter: 6, verse: 14, text: 'For sin shall not have dominion over you: for ye are not under the law, but under grace.' },
    { book: 45, chapter: 8, verse: 28, text: 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.' },
    { book: 47, chapter: 10, verse: 4, text: 'For the weapons of our warfare are not carnal, but mighty through God to the pulling down of strong holds;' },
    { book: 47, chapter: 10, verse: 5, text: 'Casting down imaginations, and every high thing that exalteth itself against the knowledge of God, and bringing into captivity every thought to the obedience of Christ;' },
    { book: 49, chapter: 3, verse: 20, text: 'Now unto him that is able to do exceeding abundantly above all that we ask or think, according to the power that worketh in us,' },
    { book: 50, chapter: 4, verse: 8, text: 'Finally, brethren, whatsoever things are true, whatsoever things are honest, whatsoever things are just, think on these things.' },
    { book: 50, chapter: 4, verse: 9, text: 'Those things, which ye have both learned, and received, and heard, and seen in me, do: and the God of peace shall be with you.' },
    { book: 50, chapter: 4, verse: 13, text: 'I can do all things through Christ which strengtheneth me.' },
    { book: 55, chapter: 1, verse: 7, text: 'For God hath not given us the spirit of fear; but of power, and of love, and of a sound mind.' },
    { book: 62, chapter: 4, verse: 18, text: 'There is no fear in love; but perfect love casteth out fear: because fear hath torment.' },
    // Realistic distractor verses to ensure IDF behaves realistically.
    ...Array.from({ length: 120 }, (_, i) => ({
      book: 19,
      chapter: 119,
      verse: i + 1,
      text: `Blessed are the righteous servants who walk uprightly before the sanctuary in assembly ${i + 1} with steadfast devotion.`,
    })),
  ];

  const nivVerses = kjvVerses.map(v => {
    if (v.book === 23 && v.chapter === 54 && v.verse === 17) {
      return { ...v, text: 'No weapon forged against you will prevail, and you will refute every tongue that accuses you.' };
    }
    if (v.book === 24 && v.chapter === 29 && v.verse === 11) {
      return { ...v, text: 'For I know the plans I have for you, declares the LORD, plans to prosper you and not to harm you, plans to give you hope and a future.' };
    }
    if (v.book === 45 && v.chapter === 8 && v.verse === 28) {
      return { ...v, text: 'And we know that in all things God works for the good of those who love him, who have been called according to his purpose.' };
    }
    if (v.book === 50 && v.chapter === 4 && v.verse === 13) {
      return { ...v, text: 'I can do all this through him who gives me strength.' };
    }
    if (v.book === 55 && v.chapter === 1 && v.verse === 7) {
      return { ...v, text: 'For the Spirit God gave us does not make us timid, but gives us power, love and self-discipline.' };
    }
    return v;
  });

  library.importBible({
    version: { id: 'KJV', name: 'King James Version', language: 'en', attribution: 'Public domain' },
    verses: kjvVerses,
    replace: true,
  });
  library.importBible({
    version: { id: 'NIV', name: 'New International Version', language: 'en', attribution: 'Test fixture' },
    verses: nivVerses,
    replace: true,
  });

  return {
    library,
    async cleanup() {
      library.close();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

function refOf(sel: { kind: string; book?: number; chapter?: number; verse?: number; endVerse?: number }): string {
  return sel.endVerse && sel.endVerse > (sel.verse ?? 0)
    ? `${sel.book}:${sel.chapter}:${sel.verse}-${sel.endVerse}`
    : `${sel.book}:${sel.chapter}:${sel.verse}`;
}

test('surgical suggestions extract scriptures from long preaching blocks, paraphrases and mixed versions', async () => {
  const { library, cleanup } = await createMultiEditionLibrary();
  try {
    // 1. Long >96-word uninterrupted preaching block with buried paraphrase (Jeremiah 29:11 in NIV)
    const longBlock = 'Sometimes when you are going through a dark season in January and February and nothing seems to be working out in your office or your home, people start asking where is God in all of this. You have to remind yourself that God knows the plans he has for you, plans to prosper you and not to harm you, plans to give you a hope and a future. That is why we do not panic when we hear bad news on television or social media because our destiny is anchored in the faithfulness of our creator who never fails and never changes and continues to watch over every single one of us.';
    const jer = library.suggestScriptures('KJV', longBlock);
    assert.ok(jer.length >= 1, 'Expected Jeremiah 29:11 from >100w block');
    assert.equal(refOf(jer[0].cue.selection), '24:29:11');
    assert.equal(jer[0].cue.selection.kind === 'scripture' && jer[0].cue.selection.versionId, 'KJV');

    // 2. KJV + NIV blended quote (Isaiah 54:17) while selected version is NIV
    const isa = library.suggestScriptures(
      'NIV',
      'Listen carefully about spiritual warfare in your family. No weapon forged against you shall prosper, and every tongue that rises against you in judgment you will refute and condemn.'
    );
    assert.ok(isa.length >= 1, 'Expected Isaiah 54:17 from KJV+NIV blend');
    assert.equal(refOf(isa[0].cue.selection), '23:54:17');
    assert.equal(isa[0].cue.selection.kind === 'scripture' && isa[0].cue.selection.versionId, 'NIV');

    // 3. KJV + NIV blend (Romans 8:28) and KJV + NIV blend (Philippians 4:13)
    const rom8 = library.suggestScriptures(
      'NIV',
      'Regardless of what the economy looks like right now, we know that all things work together for the good of those who love God and are called according to his purpose.'
    );
    assert.equal(refOf(rom8[0].cue.selection), '45:8:28');

    const phil413 = library.suggestScriptures(
      'NIV',
      'Do not tell me you cannot finish that degree because I can do all things through Christ who gives me strength.'
    );
    assert.equal(refOf(phil413[0].cue.selection), '50:4:13');

    // 4. Real Dec 13 sermon paraphrases & long-block quotes
    const rom6 = library.suggestScriptures('KJV', 'How do I know that? The Bible say that sin will not have dominion over you. So if sin cannot have dominion over you, something else must.');
    assert.equal(refOf(rom6[0].cue.selection), '45:6:14');

    const tim = library.suggestScriptures('KJV', 'according to Timothy, God did not give us the spirit of fear.');
    assert.equal(refOf(tim[0].cue.selection), '55:1:7');

    const torment = library.suggestScriptures('KJV', 'Ah, the Bible say fear also has torment. Have you come across that scripture? Fear has torment.');
    assert.equal(refOf(torment[0].cue.selection), '62:4:18');

    const job = library.suggestScriptures('KJV', 'I like the way Job said it, for though you persecute him or torment him, he did not say I will die. He said, yet will I trust in the name of the Lord.');
    assert.equal(refOf(job[0].cue.selection), '18:13:15');

    const zech = library.suggestScriptures('KJV', 'I will get the job done because it is not by power, it is not by might, it is by the Spirit of the Lord.');
    assert.equal(refOf(zech[0].cue.selection), '38:4:6');

    const eph = library.suggestScriptures('KJV', 'Things that you picture in your mind are in the future. And the Bible says in Ephesians that God will do exceedingly abundantly above all that you ask or think.');
    assert.equal(refOf(eph[0].cue.selection), '49:3:20');

    const cor = library.suggestScriptures('KJV', 'This is 2 Corinthians 14, pulling down imaginations.');
    assert.ok(cor.some(s => refOf(s.cue.selection) === '47:10:4' || refOf(s.cue.selection) === '47:10:5'), 'Expected 2 Corinthians 10:4 or 10:5 despite invalid chapter 14');
  } finally {
    await cleanup();
  }
});

test('spoken reference quirks, multi-reference blocks, contextual jumps and noise guards work cleanly', async () => {
  const { library, cleanup } = await createMultiEditionLibrary();
  try {
    // ASR "and Numbers verse number 13"
    const ps145 = library.suggestScriptures('KJV', "This year our theme is Dominion. Psalm 145 and Numbers verse number 13, God's dominion is throughout all generations.");
    assert.equal(refOf(ps145[0].cue.selection), '19:145:13');

    // Bridge verb "Philippians 4, look at verse number 8"
    const phil48 = library.suggestScriptures('KJV', 'Philippians 4, look at verse number 8, the way God wants you to think.');
    assert.equal(refOf(phil48[0].cue.selection), '50:4:8');

    // Explicit chapter projection request
    const ps91 = library.suggestScriptures('KJV', 'Project Psalm 91 on the screen. I need you to get this.');
    assert.equal(refOf(ps91[0].cue.selection), '19:91:1');

    // Contextual verse jump & next verse
    const ps91v3 = library.suggestScriptures('KJV', 'Look at verse number 3.', { recentChapter: { book: 19, chapter: 91 } });
    assert.equal(refOf(ps91v3[0].cue.selection), '19:91:3');

    const nextV = library.suggestScriptures('KJV', 'The next verse.', {
      live: { kind: 'scripture', versionId: 'KJV', book: 50, chapter: 4, verse: 8 },
    });
    assert.equal(refOf(nextV[0].cue.selection), '50:4:9');

    // Multi-reference paragraph surfaces BOTH references in Top 3 (latest first)
    const multi = library.suggestScriptures('KJV', 'We started in John 3:16 where God so loved the world, and then Romans 5:8 says while we were yet sinners Christ died for us.');
    const multiRefs = multi.map(s => refOf(s.cue.selection));
    assert.ok(multiRefs.includes('45:5:8'), 'Expected Romans 5:8 in Top 3');
    assert.ok(multiRefs.includes('43:3:16'), 'Expected John 3:16 in Top 3');

    // Noise & negation guards
    const negated = library.suggestScriptures('KJV', 'Uh, that is not Psalm 103 and verse number 12.');
    assert.equal(negated.length, 0);

    const isOne = library.suggestScriptures('KJV', 'Prosperity is one of them. Longevity is one of them.');
    assert.equal(isOne.length, 0);

    const chatter = library.suggestScriptures('KJV', 'Good morning everyone, please welcome your neighbor on the left and right, let us appreciate the choir and media team this morning.');
    assert.equal(chatter.length, 0);
  } finally {
    await cleanup();
  }
});

test('ListeningSessions attaches review-only Top-3 suggestions without weakening auto-publish safety', async () => {
  const { library, cleanup } = await createMultiEditionLibrary();
  try {
    const sessions = new ListeningSessions(library, () => {});
    const lease = sessions.start('ch-1', 'user-1', {
      mode: 'automatic',
      language: 'en',
      commands: false,
      provider: 'assemblyai',
      followReading: true,
    });
    const rev = library.workspace('ch-1').revision;

    // 1. Multi-reference conflict must NOT auto-publish, yet MUST populate Top 3 suggestions for review
    const conflict = sessions.accept(
      'ch-1', lease.id, 'user-1', 1, 'scripture',
      'Look at John 3:16 and also Romans 5:8 this morning.',
      0, rev, undefined, true, true
    );
    assert.equal(conflict.switched, false);
    assert.equal(conflict.decision, 'conflict');
    assert.ok((conflict.suggestions?.length ?? 0) >= 2);
    assert.ok(conflict.suggestions!.some(s => refOf(s.cue.selection) === '43:3:16'));
    assert.ok(conflict.suggestions!.some(s => refOf(s.cue.selection) === '45:5:8'));

    // 2. Paraphrase in a long block must NOT auto-publish, yet MUST surface Luke 10:19 in suggestions
    const para = sessions.accept(
      'ch-1', lease.id, 'user-1', 2, 'scripture',
      'Amen. He restored it unto us. He told the disciples, I have given you power over all the powers of the enemy, anything the devil can do, you have authority over that thing.',
      0, rev, undefined, true, true
    );
    assert.equal(para.switched, false);
    assert.ok((para.suggestions?.length ?? 0) >= 1);
    assert.equal(refOf(para.suggestions![0].cue.selection), '42:10:19');

    // 3. StreamingEvidenceGate retains Top-3 review suggestions even when suppressing ambiguous candidate
    const gate = new StreamingEvidenceGate();
    const suppressed = gate.apply({
      ...para,
      candidate: para.suggestions![0].cue,
      match: 'phrase',
      quoteAmbiguous: true,
      score: 0.7,
    }, false, 3, 100);
    assert.equal(suppressed.candidate, null);
    assert.ok((suppressed.suggestions?.length ?? 0) >= 1);
  } finally {
    await cleanup();
  }
});
