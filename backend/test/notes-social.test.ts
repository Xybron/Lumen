import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { FONT_STACKS, RENDER_FONT_FILES, fontFaceCSS, fontType } from '../../shared/render-fonts.js';
import { DEFAULT_SOCIAL_CTA, SocialContentSchema, draftSocial, finishSocial, generateSocial, knownReferences, referencesIn } from '../src/notes-social.js';
import { authoringRequest } from '../../shared/authoring-cloud.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import type { RecapContent, SocialContent } from '../../shared/recap.js';
import { CREATIVE_THEMES, socialCaption, socialHTML } from '../../shared/social.js';
import { recapHTML } from '../../shared/recap.js';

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
  assert.equal(social.keys.length, 2);
  assert.equal(social.keys[0].statement, 'Dominion is *supreme authority and control*');
  assert.equal(social.keys[0].line, 'Dominion was given to man at creation in Genesis 1:26.');
  assert.deepEqual(social.keys[0].refs, ['Genesis 1:26']);
  // A long point falls back to the lesson heading, without its "Lesson 2:" label.
  assert.equal(social.keys[1].statement, 'Restoration Through *Christ*');
  assert.deepEqual(social.keys[1].refs, ['Psalm 145']);
  assert.deepEqual(social.week.actions, ['Overcome fear by cultivating courage and faith', 'Speak God’s word over your life daily', 'Renew your mind']);
  assert.deepEqual(social.week.refs, ['Genesis 1:26', 'Psalm 145', 'Numbers 13']);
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
  assert.equal(social.keys.length, 2);
  assert.deepEqual(social.keys[0].refs, ['Genesis 1:26']);
  assert.deepEqual(social.week.actions, ['Pray', 'Fast', 'Give']);
  assert.deepEqual(social.week.refs, ['Psalm 145']);
  assert.deepEqual(social.hashtags, ['#Faith', '#Dominion', '#KingdomLife']);
  assert.deepEqual(social.cta, { title: 'Watch on YouTube', detail: '' });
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
  const social: SocialContent = { ...draftSocial(recap), title: '</script><img src=x onerror=alert(1)> *Dominion*', hook: '<b>bold</b>', keys: [{ statement: 'A *safe* <svg onload=alert(1)>', line: '"quoted" & more', refs: ['<i>Genesis 1:26</i>'] }] };
  for (const theme of CREATIVE_THEMES) for (const socialShape of ['portrait', 'square', 'story'] as const) {
    const html = socialHTML(social, recap, { ...defaultRecapDesign, theme, socialShape }, { name: '<script>bad</script>', logo: 'https://example.com/logo.png' });
    assert.equal(html.match(/<article class="sheet/g)?.length, 3, `${theme} ${socialShape}`);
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
