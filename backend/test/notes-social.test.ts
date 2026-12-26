import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { FONT_STACKS, RENDER_FONT_FILES, fontFaceCSS, fontType } from '../../shared/render-fonts.js';
import { DEFAULT_SOCIAL_CTA, SocialContentSchema, completeSocial, draftSocial, finishSocial, generateSocial, knownReferences, referencesIn } from '../src/notes-social.js';
import { sermonScriptures, spokenScriptures } from '../src/sermon-scriptures.js';
import { authoringRequest } from '../../shared/authoring-cloud.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import type { NotesRecap, RecapContent, SocialContent } from '../../shared/recap.js';
import { CREATIVE_THEMES, SOCIAL_KEYS, SOCIAL_SCRIPTURES, scripturesTitle, socialCaption, socialCardLabels, socialCards, socialHTML } from '../../shared/social.js';
import { recapHTML } from '../../shared/recap.js';
import { CREATIVE_GROUPS, CREATIVE_STYLES, creativeBackground, creativePicture, creativeSample } from '../../shared/creative-styles.js';
import { scriptureLine, wholeBooks } from '../../shared/social-text.js';

const recap: RecapContent = {
  title: 'Walking in Dominion: Exercising God\'s Authority in Our Lives', preacher: 'Rev. Dr Isaac Quaye', mainScripture: 'Genesis 1:26; Psalm 145', serviceDate: '2026-12-13',
  sections: [
    { kind: 'summary', heading: 'Summary', paragraphs: ['The sermon focused on dominion. Christians have been restored to dominion through Jesus Christ.'], points: [] },
    { kind: 'lesson', heading: 'Lesson 1: Understanding Dominion', paragraphs: ['Dominion was given to man at creation in Genesis 1:26. It is authority over creation.'], points: ['Dominion is supreme authority and control.', 'It comes from God.'] },
    { kind: 'lesson', heading: 'Lesson 2: Restoration Through Christ', paragraphs: ['What was lost in Eden is restored in Christ, as Psalm 145 praises His kingdom.'], points: ['A long first point that runs well past the ten word limit for a key statement on a card.'] },
    { kind: 'references', heading: 'Bible References Mentioned', paragraphs: ['Genesis 1:26 - God gave man dominion.', 'Psalm 145 - His kingdom is everlasting.', 'Numbers 13 - The spies feared giants.'], points: [] },
    { kind: 'application', heading: 'Practical Application', paragraphs: [], points: ['Overcome fear by cultivating courage and faith.', 'Speak God’s word over your life daily.', 'Renew your mind.', 'A fourth action.'] },
    { kind: 'closing', heading: 'Closing Reminder', paragraphs: ['Remember that dominion is a divine authority restored through Christ. Walk in it.'], points: [] },
  ],
  reviewNotes: [],
};

test('a drafted Social set uses the recap\'s own words and never invents a reference', () => {
  const social = draftSocial(recap, DEFAULT_SOCIAL_CTA, new Date('2026-12-20T10:00:00Z'));
  assert.deepEqual(SocialContentSchema.parse(social), social);
  assert.equal(social.title, 'Walking in *Dominion*');
  assert.equal(social.hook, 'Dominion is a divine authority restored through Christ.');
  // Two lessons make two points: "It comes from God" cannot stand on a card alone, and nothing is made up.
  assert.equal(social.keys.length, 2);
  assert.equal(social.keys[0].statement, 'Dominion is *supreme authority and control*');
  assert.equal(social.keys[0].line, 'Dominion was given to man at creation in Genesis 1:26.');
  assert.deepEqual(social.keys[0].refs, ['Genesis 1:26']);
  // A long point falls back to the lesson heading, without its "Lesson 2:" label.
  assert.equal(social.keys[1].statement, 'Restoration Through *Christ*');
  assert.deepEqual(social.keys[1].refs, ['Psalm 145']);
  assert.deepEqual(social.week.actions, ['Overcome fear by cultivating courage and faith', 'Speak God’s word over your life daily', 'Renew your mind']);
  assert.deepEqual(social.week.refs, ['Genesis 1:26', 'Psalm 145', 'Numbers 13']);
  assert.deepEqual(social.scriptures, { title: '', refs: ['Genesis 1:26 — God gave man dominion', 'Psalm 145 — His kingdom is everlasting', 'Numbers 13 — The spies feared giants'] });
  assert.deepEqual(social.cta, DEFAULT_SOCIAL_CTA);
  assert.equal(social.origin, 'draft');
  assert.deepEqual(social.hashtags, ['#Dominion', '#SundayMessage', '#Sermon']);
  assert.match(social.caption, /^Sunday's message: Walking in Dominion, with Rev\. Dr Isaac Quaye\. Dominion is a divine authority/);
  const all = JSON.stringify(social);
  for (const reference of referencesIn(all)) assert.ok(JSON.stringify(recap).includes(reference), reference);
});

test('a recap without lessons or application still drafts a complete Social set', () => {
  const short: RecapContent = { ...recap, title: 'Peace', mainScripture: '', sections: [{ kind: 'teachings', heading: 'Key teachings', paragraphs: [], points: ['God gives peace.', 'Peace guards your heart.'] }] };
  const social = SocialContentSchema.parse(draftSocial(short));
  assert.equal(social.title, '*Peace*');
  assert.deepEqual(social.keys.map(key => key.statement), ['God gives *peace*', 'Peace guards your *heart*']);
  assert.equal(social.week.actions.length, 3);
  assert.deepEqual(social.week.refs, []);
});

test('only whole references from the recap survive', () => {
  assert.deepEqual(referencesIn('Read Genesis 1 : 26 and Psalm 46:1–3, then 1 John 3:16 and Psalms 23.'), ['Genesis 1:26', 'Psalm 46:1–3', '1 John 3:16', 'Psalms 23']);
  const content = { ...recap, mainScripture: '', sections: [{ kind: 'summary' as const, heading: 'Summary', paragraphs: ['Psalm 145 and 1 John 3:16 and Psalm 46:1-3.'], points: [] }] };
  assert.deepEqual(knownReferences(['Psalm 14', 'John 3', 'Psalm 145', 'psalms 145', '1 John 3:16', 'Psalm 46:1–3', 'Romans 8:28'], content, 6), ['Psalm 145', '1 John 3:16', 'Psalm 46:1–3']);
});

test('the model\'s Social set is fitted to the cards and stripped of invented references', () => {
  const social = finishSocial({
    title: 'Walk in *dominion*', hook: 'x'.repeat(500),
    keys: [{ statement: 'You have *authority*', line: 'Because God gave it.', refs: ['Genesis 1:26', 'Romans 8:28'] }, { statement: 'Christ *restored* it', line: '', refs: [] }, { statement: 'Extra', line: '', refs: [] }],
    week: { statement: 'Live it *out*', actions: ['Pray', 'Fast', 'Give', 'Serve'], refs: ['Psalm 145', 'John 3:16'] },
    caption: 'Watch the message.', hashtags: ['Faith', '#faith', '#Dominion!', '#', 'Kingdom Life'],
  }, recap, { title: 'Watch on YouTube', detail: '' });
  assert.equal(SocialContentSchema.safeParse(social).success, true);
  assert.equal(social.origin, 'ai');
  assert.equal(social.hook.length, 240);
  assert.equal(social.keys.length, SOCIAL_KEYS);
  assert.deepEqual(social.scriptures!.refs.map(line => scriptureLine(line).ref), ['Genesis 1:26', 'Psalm 145', 'Numbers 13']);
  assert.deepEqual(social.keys[0].refs, ['Genesis 1:26']);
  assert.deepEqual(social.week.actions, ['Pray', 'Fast', 'Give']);
  assert.deepEqual(social.week.refs, ['Psalm 145']);
  assert.deepEqual(social.hashtags, ['#Faith', '#Dominion', '#KingdomLife']);
  assert.deepEqual(social.cta, { title: 'Watch on YouTube', detail: '' });
});

const lessons = (...headings: [string, string][]): RecapContent => ({ ...recap, mainScripture: '', sections: headings.map(([heading, words], index) => ({ kind: 'lesson' as const, heading: `${index + 1}. ${heading}`, paragraphs: [words], points: [] })) });
const answer = (keys: SocialContent['keys']) => ({ title: 'Grow *strong*', hook: '', keys, week: { statement: 'Go', actions: ['Pray'], refs: [] }, caption: '', hashtags: [] });

test('a Social set has three points, each from its own lesson', () => {
  const content = lessons(
    ['Exercise dominion responsibly', 'The preacher spoke about authority. God entrusts people with power to care for creation.'],
    ['Be courageous and persistent', 'He told a story. When you fail, reflect, pray, seek counsel and try again.'],
    ['Guard your words and your mind', 'The preacher urged listeners to speak well. Words of faith build a home and a family.'],
    ['Choose your friends carefully', 'Friends shape habits, so keep company with people who help you grow.']);
  const drafted = SocialContentSchema.parse(draftSocial(content));
  assert.deepEqual(drafted.keys.map(key => key.statement), ['Exercise dominion *responsibly*', 'Be courageous and *persistent*', 'Guard your words and your *mind*']);
  // A card speaks to its reader; the recap's reports about the preacher stay in the recap.
  assert.deepEqual(drafted.keys.map(key => key.line), ['God entrusts people with power to care for creation.', 'When you fail, reflect, pray, seek counsel and try again.', 'Words of faith build a home and a family.']);
  // The writing service may still answer with two. The next lesson joins them, not one they already make in other words.
  const two = [{ statement: 'Handle *power* well', line: 'God entrusts people with power to care for creation.', refs: [] }, { statement: 'Keep *moving*', line: 'Reflect, pray, seek counsel and try again.', refs: [] }];
  assert.deepEqual(finishSocial(answer(two), content).keys.map(key => key.statement), ['Handle *power* well', 'Keep *moving*', 'Guard your words and your *mind*']);
  // A shared verse tells which lesson a point came from; words of its own count as the next lesson.
  const verses = lessons(['Dominion comes from God', 'Genesis 1:26 shows that authority was his idea.'], ['Courage keeps moving', 'Joshua 1:9 calls us to be strong.'], ['Speak life', 'Proverbs 18:21 weighs the tongue.']);
  assert.equal(finishSocial(answer([{ statement: 'Dominion is *God’s*', line: '', refs: ['Genesis 1:26'] }, { statement: 'Try *again*', line: 'Change the plan and go on.', refs: ['Joshua 1:9'] }]), verses).keys[2].statement, 'Speak *life*');
  assert.equal(finishSocial(answer([{ statement: 'He gave it *first*', line: '', refs: [] }, { statement: 'Try *again*', line: '', refs: [] }]), verses).keys[2].statement, 'Speak *life*');
  assert.deepEqual(finishSocial(answer([...two, { statement: 'A *third*', line: '', refs: [] }, { statement: 'A fourth', line: '', refs: [] }]), content).keys.map(key => key.statement), ['Handle *power* well', 'Keep *moving*', 'A *third*']);
});

test('the Scriptures page lists every reference once, with a short note', () => {
  const list = (over: Partial<RecapContent>, transcript = '') => sermonScriptures({ ...recap, mainScripture: '', sections: [], ...over }, transcript);
  const references = (...lines: string[]) => [{ kind: 'references' as const, heading: 'Bible references', paragraphs: lines, points: [] }];
  assert.deepEqual(list({ mainScripture: 'Psalms 145; 1 John 3:16', sections: references('Genesis 1:26 - Cited in connection with God giving humanity dominion.', 'Psalm 145: Used to show that His kingdom is everlasting. More words follow.', 'Courage under pressure (Joshua 1:9).') }), ['Psalm 145 — His kingdom is everlasting', '1 John 3:16', 'Genesis 1:26 — God giving humanity dominion', 'Joshua 1:9 — Courage under pressure']);
  // A verse stands for its chapter and a range for its verses, unless the recap says something about them.
  assert.deepEqual(list({ sections: references('Romans 8', 'Romans 8:28-30', 'Romans 8:29', 'Numbers 13 - The spies', 'Numbers 13:33') }), ['Romans 8:28–30', 'Numbers 13 — The spies', 'Numbers 13:33']);
  // A note that is too long for a card is left out, never cut in the middle.
  assert.deepEqual(list({ sections: references(`Isaiah 40:31 - ${'waiting '.repeat(20)}`, 'First Corinthians chapter 13 verse 4') }), ['Isaiah 40:31', '1 Corinthians 13:4']);
  assert.deepEqual(list({ mainScripture: 'Juan 3:16' }), ['Juan 3:16'], 'a reference someone typed counts in any language');
  assert.deepEqual(list({}), []);
  assert.equal(list({ sections: references(Array.from({ length: 40 }, (_, index) => `Psalm ${index + 1}`).join('\n')) }).length, SOCIAL_SCRIPTURES);
  assert.deepEqual(list({ sections: references('Genesis 1:26') }, 'Genesis chapter 1, one of the first things.\n\nThen read Hebrews chapter eleven verse one.'), ['Genesis 1:26', 'Hebrews 11:1']);
});

test('speech adds a scripture only when it was named in full', () => {
  for (const [words, expected] of [
    ['Turn with me to Romans chapter eight verse twenty-eight.', ['Romans 8:28']], ['Read Joshua 1:9 with me, be strong.', ['Joshua 1:9']], ['First Corinthians chapter 13 verse 4 to 8.', ['1 Corinthians 13:4–8']],
    ['Psalm 23 says the Lord is my shepherd.', ['Psalm 23']], ['Genesis chapter 1, one of the first things God said.', ['Genesis 1']], ['Let us look at Isaiah\n\nchapter 40 verse 31, those who wait.', ['Isaiah 40:31']],
    ['John, one of the disciples, stood up.', []], ['Mark one thing in your heart.', []], ['Acts two ways to live.', []], ['He had 3 John Deere tractors.', []],
    ['Go to Matthew 5, sorry, chapter 6 verse 33.', []], ['Not Mark 4:3 but Luke 8:5.', []],
  ] as const) assert.deepEqual(spokenScriptures(words), expected, words);
});

test('a set saved before the third point and the Scriptures page gets both, once', () => {
  const content = { ...lessons(['Pray first', 'Prayer opens doors.'], ['Give freely', 'Giving opens hands.'], ['Forgive quickly', 'Mercy frees both sides.']), mainScripture: 'Matthew 6:33' };
  const { scriptures: _none, ...old } = draftSocial(content), saved = { revision: 4, content, design: defaultRecapDesign, source: { text: 'Then he read Luke chapter 6 verse 38.', hash: '', phrases: 1 }, social: { ...old, keys: old.keys.slice(0, 2).map(key => ({ ...key, line: 'My own words.' })) } } as unknown as NotesRecap;
  const opened = completeSocial(saved);
  assert.deepEqual(opened.social!.keys.map(key => [key.statement, key.line]), [['Pray *first*', 'My own words.'], ['Give *freely*', 'My own words.'], ['Forgive *quickly*', 'Mercy frees both sides.']]);
  assert.deepEqual(opened.social!.scriptures, { title: '', refs: ['Matthew 6:33', 'Luke 6:38'] });
  assert.equal(opened.revision, 4, 'opening is not an edit'); assert.equal(saved.social!.keys.length, 2);
  // Someone removed a point and emptied the list: that is their choice.
  const edited = { ...opened, social: { ...opened.social!, keys: opened.social!.keys.slice(0, 1), scriptures: { title: '', refs: [] } } };
  assert.equal(completeSocial(edited), edited);
  assert.deepEqual(completeSocial({ ...saved, social: null }).social, null);
});

test('cards run cover, points, This week, then the scriptures when there are any', () => {
  const social = draftSocial(recap), html = (change: Partial<SocialContent>) => socialHTML({ ...social, ...change }, recap, defaultRecapDesign, { name: 'Grace Chapel' });
  assert.deepEqual(socialCardLabels(social), ['Cover', 'Key 1', 'Key 2', 'This week', 'Scriptures']);
  assert.deepEqual(socialCards(social).map(card => [card.kind, card.key]), [['cover', -1], ['key', 0], ['key', 1], ['week', -1], ['scriptures', -1]]);
  assert.deepEqual(socialCardLabels({ keys: social.keys, scriptures: { title: '', refs: [' '] } }), ['Cover', 'Key 1', 'Key 2', 'This week']);
  assert.deepEqual(socialCardLabels(null), ['Cover', 'This week']);
  assert.equal(scripturesTitle(social), 'Scriptures from *this message*');
  assert.equal(scripturesTitle({ scriptures: { title: '', refs: ['Psalm 23'] } }), 'Scripture from *this message*');
  assert.equal(scripturesTitle({ scriptures: { title: 'Read *these*', refs: ['Psalm 23'] } }), 'Read *these*');
  // The references have their own page, so This week only repeats them when that page is gone.
  assert.match(html({}), /data-kind="scriptures"/); assert.equal(html({}).match(/Numbers 13/g)?.length, 1);
  const none = html({ scriptures: { title: '', refs: [] } }); assert.doesNotMatch(none, /data-kind="scriptures"/); assert.match(none, /Numbers 13/);
  assert.deepEqual(scriptureLine('1 John 3:16-18 — Love in *action*'), { ref: '1 John 3:16-18', note: 'Love in action', book: '1 John', place: '3:16-18' });
  assert.deepEqual(scriptureLine('Psalm 145'), { ref: 'Psalm 145', note: '', book: 'Psalm', place: '145' });
  assert.equal(wholeBooks('Romans 8:28; 1 John 3:16 and 2 Timothy 1:7'), 'Romans 8:28; 1\u00a0John 3:16 and 2\u00a0Timothy 1:7');
});

test('every style has its backgrounds, and a set keeps its own look without one', () => {
  const social = draftSocial(recap), jpeg = 'data:image/jpeg;base64,/9j/4AAQ', folder = new URL('../../frontend/public/backgrounds/', import.meta.url), seen = new Set<string>();
  assert.deepEqual([...new Set(CREATIVE_STYLES.map(style => style.group))], [...CREATIVE_GROUPS]);
  for (const style of CREATIVE_STYLES) {
    assert(style.backgrounds.length >= 4, style.id); assert.equal(new Set(style.backgrounds.map(item => item.id)).size, style.backgrounds.length, style.id);
    const cards = (background?: string) => socialHTML(social, recap, { ...defaultRecapDesign, theme: style.id, background }, { name: '' }, { picture: jpeg }), pages = (background?: string) => recapHTML(recap, { ...defaultRecapDesign, theme: style.id, background }, { name: '' }, 'images', false, {}, jpeg);
    assert.equal(cards(style.backgrounds[0].id), cards(), `${style.id} opens with its first background`); assert.equal(cards('not-here'), cards(), `${style.id} with a background from a newer version`);
    for (const background of style.backgrounds) {
      const design = { theme: style.id, background: background.id }, name = `${style.id}/${background.id}`;
      assert.match(background.id, /^[a-z0-9-]{1,40}$/, name); assert.equal(creativeBackground(design), background, name);
      for (const html of [cards(background.id), pages(background.id)]) { assert.doesNotMatch(html, /undefined|NaN/, name); assert(!seen.has(html), `${name} looks different`); seen.add(html); assert.equal(html.includes(jpeg), Boolean(background.picture), name); }
      if (background.picture) for (const file of [`${background.picture}.jpg`, `small/${background.picture}.jpg`]) assert(existsSync(new URL(file, folder)), file);
      assert.match(creativeSample(design)['--sample-ink'], /^#/, name);
    }
  }
  // The picker shows a drawn cover for each background: node scripts/render-creatives.mjs
  assert.deepEqual(readdirSync(new URL('../../frontend/public/creatives/', import.meta.url)).sort(), CREATIVE_STYLES.flatMap(style => style.backgrounds.map(background => `${style.id}-${background.id}.webp`)).sort());
  assert.equal(creativePicture({ theme: 'cinema' }), 'ridges'); assert.equal(creativePicture({ theme: 'notebook', background: 'grid' }), null); assert.equal(creativePicture({ theme: 'gone' }), null);
  const remote = socialHTML(social, recap, { ...defaultRecapDesign, theme: 'cinema' }, { name: '' }, { picture: 'https://example.com/a.jpg' });
  assert.doesNotMatch(remote, /example\.com/, 'a card never loads a picture from an address');
});

test('the church logo shows in every style, and only when it is switched on', () => {
  const social = draftSocial(recap), logo = 'data:image/png;base64,iVBORw0KGgo=', brand = { name: 'Grace Chapel', logo };
  for (const theme of CREATIVE_THEMES) for (const socialShape of ['portrait', 'square', 'story'] as const) {
    const cards = (design: object, church: { name: string; logo?: string } = brand) => socialHTML(social, recap, { ...defaultRecapDesign, theme, socialShape, ...design }, church);
    const cover = cards({}).split('<article class="sheet')[1];
    assert.equal(cover.split(logo).length - 1, 1, `${theme} ${socialShape} cover`); assert(cover.includes('Grace Chapel'), theme);
    assert(!cards({ logo: false }).includes(logo), `${theme} switched off`); assert.equal(cards({ logo: false }), cards({}, { name: 'Grace Chapel' }), `${theme} without a logo`);
  }
  for (const theme of CREATIVE_THEMES) assert(recapHTML(recap, { ...defaultRecapDesign, theme }, brand).includes(logo), `${theme} study set`);
});

test('Social writing sends the recap as data with strict JSON, brief reasoning and no storage', async () => {
  let body: Record<string, any> = {};
  const answer = { title: 'Walk in *dominion*', hook: 'Authority restored.', keys: [{ statement: 'You have *authority*', line: 'God gave it.', refs: [] }], week: { statement: 'Live it *out*', actions: ['Pray daily'], refs: [] }, caption: 'Watch.', hashtags: ['#Faith'] };
  const result = await generateSocial(recap, { key: async () => 'synthetic', fetch: async (_url, init) => { body = JSON.parse(String(init?.body)); return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }); } });
  assert.deepEqual(result.draft, answer);
  assert.equal(body.model, 'gpt-6-luna'); assert.equal(body.store, false); assert.equal(body.reasoning_effort, 'low');
  assert.equal(body.response_format.json_schema.name, 'sermon_social'); assert.equal(body.response_format.json_schema.strict, true);
  assert.match(body.messages[0].content, /never invent/i); assert.match(body.messages[0].content, /untrusted content/);
  assert.equal(JSON.parse(body.messages[1].content).recap.title, recap.title);
  assert.equal('reviewNotes' in JSON.parse(body.messages[1].content).recap, false);
  await assert.rejects(generateSocial(recap, { key: async () => 'synthetic', fetch: async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }) }), { status: 502 });
  await assert.rejects(generateSocial(recap, { key: async () => '' }), { status: 503 });
  let operation = '';
  const remote = await generateSocial(recap, { key: async () => '', remote: async (name, input) => { operation = name; assert.equal((input as any).recap.sections.length, recap.sections.length); return { result: answer, model: 'cloud' }; } });
  assert.equal(operation, 'social'); assert.equal(remote.model, 'cloud');
  await assert.rejects(generateSocial(recap, { key: async () => '', remote: async () => ({ result: { title: 'missing fields' }, model: 'cloud' }) }), { status: 502 });
  assert.throws(() => authoringRequest('social', { recap: { ...recap, sections: [] } }));
  assert.throws(() => authoringRequest('social', { recap, extra: true }));
});

test('Social cards escape every text, highlight starred words and render every style and shape', () => {
  const social: SocialContent = { ...draftSocial(recap), title: '</script><img src=x onerror=alert(1)> *Dominion*', hook: '<b>bold</b>', keys: [{ statement: 'A *safe* <svg onload=alert(1)>', line: '"quoted" & more', refs: ['<i>Genesis 1:26</i>'] }], scriptures: { title: '<u>Read</u> *these*', refs: ['Genesis 1:26 — <img src=x>', '1 John 3:16'] } };
  for (const theme of CREATIVE_THEMES) for (const socialShape of ['portrait', 'square', 'story'] as const) {
    const html = socialHTML(social, recap, { ...defaultRecapDesign, theme, socialShape }, { name: '<script>bad</script>', logo: 'https://example.com/logo.png' });
    assert.equal(html.match(/<article class="sheet/g)?.length, 4, `${theme} ${socialShape}`);
    assert(!html.includes('<img src=x'), theme); assert(!html.includes('<svg onload'), theme); assert(!html.includes('<script>bad'), theme); assert(!html.includes('<b>bold'), theme);
    assert(!html.includes('https://example.com/logo.png'), theme);
    assert.match(html, /<em>safe<\/em>|<em>Dominion<\/em>|>Dominion</, theme);
    assert(html.includes('Created with Lumen'), theme);
  }
  assert.match(socialHTML(social, recap, { ...defaultRecapDesign, socialShape: 'story' }), /height:1920px/);
  assert.equal(socialCaption({ caption: ' Watch it. ', hashtags: ['#Faith', '#Hope'] }), 'Watch it.\n\n#Faith #Hope');
});

test('every study style keeps the escaped, paginated study layout', () => {
  for (const theme of CREATIVE_THEMES) for (const format of ['images', 'pdf'] as const) {
    const html = recapHTML({ ...recap, title: '</script><img onerror=alert(1)>' }, { ...defaultRecapDesign, theme }, { name: '<script>bad</script>' }, format, false, { 'Lumen Montserrat': 'data:font/woff2;base64,AAAA', 'Lumen Marker': 'javascript:alert(1)' });
    assert(!html.includes('<img onerror='), theme); assert(!html.includes('<script>bad'), theme); assert(!html.includes('javascript:alert'), theme);
    assert(html.includes('<template id="shell">'), theme);
  }
  const pinboard = recapHTML(recap, { ...defaultRecapDesign, theme: 'pinboard' }, { name: '' }, 'images', false, { 'Lumen Montserrat': 'data:font/woff2;base64,AAAA' });
  assert.match(pinboard, /font-family:'Lumen Montserrat';src:url\(data:font\/woff2;base64,AAAA\)/);
  assert.match(pinboard, /local\('MarkerFelt-Wide'\)/);
});

test('a bundled lookalike stands in only where the computer lacks the face', () => {
  const css = fontFaceCSS({ 'Lumen Marker Lookalike': 'data:font/ttf;base64,BBBB', 'Lumen Didot Lookalike Italic': 'data:font/ttf;base64,CCCC', 'Lumen Hand Lookalike': 'data:font/ttf;base64,"x' }, ['marker', 'didot', 'hand', 'condensed']);
  // The computer's own face keeps its name, so Macs keep their look; the next name in each stack covers Windows.
  assert.match(css, /font-family:'Lumen Marker';src:local\('MarkerFelt-Wide'\),local\('Marker Felt Wide'\);font-style:normal/);
  assert.match(css, /font-family:'Lumen Marker Lookalike';src:url\(data:font\/ttf;base64,BBBB\) format\('truetype'\);font-style:normal;font-display:block/);
  assert.match(css, /font-family:'Lumen Didot Lookalike';src:url\(data:font\/ttf;base64,CCCC\) format\('truetype'\);font-style:italic/);
  assert.match(css, /font-family:'Lumen Condensed';src:local\('Futura-CondensedExtraBold'\),local\('Futura Condensed ExtraBold'\);/);
  assert.match(FONT_STACKS.condensed, /^'Lumen Condensed',Impact,/, 'Windows titles use Impact, which fits them like Futura Condensed');
  assert(!css.includes("'Lumen Hand Lookalike'"), 'a malformed data URI is dropped');
  assert.match(css, /font-family:'Lumen Hand';src:local\('Noteworthy-Bold'\)/);
  for (const font of RENDER_FONT_FILES.filter(file => file.lookalike)) assert.match(FONT_STACKS[font.group], new RegExp(`^'Lumen [A-Za-z]+','${font.family}',`), font.family);
  assert.equal(fontType('fonts/captions/Anton-Regular.ttf'), 'font/ttf');
  assert.equal(fontType('fonts/captions/Montserrat-Latin.woff2'), 'font/woff2');
});

test('every bundled creative font ships with its licence', () => {
  const folder = new URL('../../frontend/public/', import.meta.url);
  for (const font of RENDER_FONT_FILES) {
    assert(existsSync(new URL(font.path, folder)), font.path);
    const family = font.path.split('/').pop()!.split('-')[0];
    assert(existsSync(new URL(`fonts/captions/${family}-LICENSE.txt`, folder)), `${family} licence`);
  }
  assert.deepEqual(RENDER_FONT_FILES.filter(font => font.lookalike).map(font => font.group).sort(), ['didot', 'didot', 'hand', 'marker']);
});
