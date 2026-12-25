import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, testStation, until, type Phone, type StationSetup } from './helpers/remote-fakes.js';

const { JoinCodes, remoteAddress } = await import('../src/remote/codes.js');
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const RUTH = 'ruth@example.com', STRANGER = 'nobody@example.com';
type Context = Parameters<typeof testStation>[0];

/** A link for Ruth alone, and a phone at its code screen. */
async function asked(t: Context, address = RUTH, options: StationSetup = {}) {
  const at = await testStation(t, options), link = await at.link({ who: 'people', people: [RUTH, 'ada@example.com'], name: 'Lyrics team' }), phone = at.phone('Ruth', link),
    line = await phone.hello({ name: null });
  assert.deepEqual(await line.next('wait'), { t: 'wait', link: 'Lyrics team', station: 'Grace Chapel', for: 'email' });
  await line.send({ t: 'email', name: 'Ruth', address });
  return { at, link, phone, line };
}
const sentTo = async (at: { cloud: { codes: { address: string; code: string }[] } }, count = 1) => (await until('an email', () => at.cloud.codes[count - 1])).code;
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

test('an address is one plain address', () => {
  for (const [typed, clean] of [['Ruth@Example.com ', RUTH], ['  o\'brien+church@mail.example.co.uk', 'o\'brien+church@mail.example.co.uk'],
    ['a@b.co', 'a@b.co']]) assert.equal(remoteAddress(typed), clean);
  for (const typed of ['', 'ruth', 'ruth@', '@example.com', 'ruth@example', 'ruth@@example.com', 'ruth@example..com', 'ru th@example.com', 'a@b.co, c@d.co', 'a@b.co\nBcc: c@d.co', '<a@b.co>',
    '"a"@b.co', '.a@b.co', 'a.@b.co', 'a..b@c.co', `${'a'.repeat(65)}@b.co`, `a@${'b'.repeat(250)}.co`, 'a@b.c', 'a@-b.co', 'a@127.0.0.1', 'ruth@exämple.com'])
    assert.equal(remoteAddress(typed), null, JSON.stringify(typed));
  const from = performance.now(); for (const typed of ['a.'.repeat(120), `${'a-'.repeat(120)}@`, `a@${'b-'.repeat(120)}`, `a@${'b.'.repeat(120)}`]) remoteAddress(typed);
  assert.ok(performance.now() - from < 50, 'and none takes long to refuse');
});

test('a code opens its link once, within ten minutes and five tries', () => {
  let now = 0;
  const codes = new JoinCodes(() => now), make = (link: string, address = RUTH, listed = true) => {
    const code = codes.make(link, address, listed); assert.match(String(code), /^\d{6}$/); return code!;
  };
  let code = make('a'); assert.equal(codes.try('b', RUTH, code, true), 'expired', 'another link'); assert.equal(codes.try('a', 'ada@example.com', code, true), 'expired', 'another person');
  assert.equal(codes.try('a', RUTH, ` ${code.slice(0, 3)} ${code.slice(3)} `, true), 'right'); assert.equal(codes.try('a', RUTH, code, true), 'expired', 'once');
  now += MINUTE; code = make('a');
  for (let count = 0; count < 4; count++) assert.equal(codes.try('a', RUTH, wrong(code), true), 'code');
  assert.equal(codes.try('a', RUTH, wrong(code), true), 'expired'); assert.equal(codes.try('a', RUTH, code, true), 'expired', 'too late for the right one');
  now += MINUTE; code = make('a'); now += 10 * MINUTE; assert.equal(codes.waits('a', RUTH), false); assert.equal(codes.try('a', RUTH, code, true), 'expired');
  now += MINUTE; const first = make('a'); now += MINUTE; const second = make('a'); if (first !== second) assert.equal(codes.try('a', RUTH, first, true), 'code', 'only the newest counts');
  assert.equal(codes.try('a', RUTH, second, true), 'right');
  now += HOUR; code = make('a'); for (const typed of ['', '0', `${code}0`, 'abcdef', '١٢٣٤٥٦', '-00001']) assert.notEqual(codes.try('a', RUTH, typed, true), 'right');
  now += HOUR; code = make('a', STRANGER, false); assert.equal(codes.try('a', STRANGER, code, false), 'code', 'the code of someone who isn’t on the list is never right');
});

test('one address gets a code a minute, five an hour and ten a day, whichever link asks', () => {
  let now = 0; const codes = new JoinCodes(() => now), sent = (link: string) => { const code = codes.make(link, RUTH, true); return code === null || code === 'limit' ? code : 'sent'; };
  assert.equal(sent('a'), 'sent'); assert.equal(codes.pause(RUTH), MINUTE); now += MINUTE - 1; assert.equal(sent('b'), null); assert.equal(codes.pause(RUTH), 1); now += 1;
  assert.equal(sent('b'), 'sent');
  for (let count = 0; count < 3; count++) { now += MINUTE; assert.equal(sent('a'), 'sent'); }
  now += MINUTE; assert.equal(sent('a'), 'limit'); assert.equal(typeof codes.make('a', 'ada@example.com', true), 'string', 'others have their own');
  now += HOUR; for (let count = 0; count < 5; count++) { assert.equal(sent('a'), 'sent'); now += MINUTE; }
  now += 2 * HOUR; assert.equal(sent('a'), 'limit', 'ten'); now += 24 * HOUR; assert.equal(sent('a'), 'sent');
  for (let count = 0; count < 3000; count++) codes.make('a', `x${count}@example.com`, false);
  assert.ok((codes as unknown as { sent: Map<string, unknown> }).sent.size <= 1002, 'addresses anyone can type don’t fill the memory');
  assert.equal(sent('a'), null, 'and don’t push out the real ones');
});

test('the right code lets a chosen person in', async t => {
  const { at, line, phone } = await asked(t), wait = await line.next('wait');
  assert.deepEqual(wait, { t: 'wait', link: 'Lyrics team', station: 'Grace Chapel', for: 'code', address: RUTH, resend: MINUTE }); assert.equal(line.admitted, 0);
  const code = await sentTo(at); assert.deepEqual(at.cloud.codes, [{ address: RUTH, code }]);
  await line.send({ t: 'code', code: wrong(code) }); assert.equal((await line.next('wait') as any).problem, 'code');
  await line.send({ t: 'code', code: `${code.slice(0, 3)} ${code.slice(3)}` }); assert.equal((await line.next('welcome')).phone.name, 'Ruth'); assert.equal(line.admitted, 1);
  const [known] = (await at.view()).links[0].phones; assert.equal(known.letIn, 'code'); assert.equal(known.email, RUTH);
  assert.equal((await phone.reload().join()).heard[0].t, 'welcome', 'and nobody is asked again'); assert.equal((await at.view()).requests.length, 0);
});

test('an address that isn’t on the list looks the same to the phone', async t => {
  const said = async (address: string) => {
    const { at, line } = await asked(t, address), heard: unknown[] = [await line.next('wait')];
    await settle(20);
    for (const message of [{ t: 'code', code: '12' }, { t: 'resend' }, { t: 'code', code: 'abc' }, { t: 'code', code: '1' }, { t: 'code', code: '2' }, { t: 'code', code: '3' },
      { t: 'code', code: '4' }]) {
      await line.send(message); heard.push(await line.next('wait'));
    }
    await at.time.forward(MINUTE, 10_000); await line.send({ t: 'resend' }); heard.push(await line.next('wait')); await settle(20); heard.push(...await line.rest());
    at.time.restore();
    return { heard: JSON.stringify(heard).replaceAll(address, 'x'), emails: at.cloud.codes.length };
  };
  const listed = await said(RUTH), stranger = await said(STRANGER);
  assert.equal(stranger.heard, listed.heard); assert.match(listed.heard, /"problem":"code".*"problem":"expired"/); assert.deepEqual([listed.emails, stranger.emails], [2, 0]);
});

test('a code screen survives a reload and a second tab, without another email', async t => {
  const { at, line, phone } = await asked(t); await line.next('wait'); const code = await sentTo(at);
  await at.time.forward(20_000); line.channel.close();
  const back = await phone.reload().hello({ name: null });
  assert.deepEqual(await back.next('wait'), { t: 'wait', link: 'Lyrics team', station: 'Grace Chapel', for: 'code', address: RUTH, resend: 40_000 });
  const tab = await phone.reload().hello({ name: null }); await tab.next('wait'); await settle(20); assert.equal(at.cloud.codes.length, 1);
  await back.send({ t: 'resend' }); assert.equal((await back.next('wait') as any).resend, 40_000, 'too early'); await settle(20); assert.equal(at.cloud.codes.length, 1);
  await tab.rest(); await back.send({ t: 'code', code }); await back.next('welcome'); await tab.next('welcome');
});

test('a code that was sent still counts when no more emails go out', async t => {
  const { at, line, phone } = await asked(t); await line.next('wait'); const code = await sentTo(at);
  at.cloud.email = false; await at.api('POST', '/check'); await until('the news', async () => (await at.view()).email === false); line.channel.close();
  const back = await phone.reload().hello({ name: null }); assert.equal((await back.next('wait')).for, 'code', 'where it was');
  await back.send({ t: 'code', code }); await back.next('welcome'); assert.equal((await at.view()).links[0].phones[0].letIn, 'code');
});

test('the code screen stays for ten minutes after the newest code', async t => {
  const { at, line, phone } = await asked(t); await line.next('wait'); await sentTo(at);
  await at.time.forward(9 * MINUTE, 10_000); await line.send({ t: 'resend' }); await line.next('wait'); const code = await sentTo(at, 2);
  await at.time.forward(9 * MINUTE, 10_000); await line.send({ t: 'code', code }); await line.next('welcome');
  const other = at.phone('Ada', { url: phone.url }), late = await other.hello({ name: null }); await late.next('wait'); await late.send({ t: 'email', name: 'Ada', address: 'ada@example.com' });
  await late.next('wait');
  await at.time.forward(10 * MINUTE + 1000, 10_000); assert.equal((await (await other.reload().hello()).next('wait')).for, 'email', 'after that it starts again');
});

test('in the moment a link runs out nobody gets in any more, and nothing is emailed', async t => {
  const at = await testStation(t), link = await at.link({ who: 'people', people: [RUTH, 'ada@example.com'], until: 'today' }), ruth = await at.phone('Ruth', link).hello({ name: null });
  await ruth.next('wait'); await ruth.send({ t: 'email', name: 'Ruth', address: RUTH }); await ruth.next('wait'); const code = await sentTo(at);
  const ada = await at.phone('Ada', link).hello({ name: null }); await ada.next('wait');
  // Before the next look at the links, which comes once a second.
  at.time.day = link.endsAt!; await ruth.send({ t: 'code', code }); assert.equal((await ruth.next('refused')).reason, 'expired');
  await ada.send({ t: 'email', name: 'Ada', address: 'ada@example.com' }); assert.equal((await ada.next('refused')).reason, 'expired');
  await settle(20); assert.equal(at.cloud.codes.length, 1); assert.deepEqual((await at.view()).links[0].phones, []);
});

test('what isn’t an address is asked for again, and a typo can be put right', async t => {
  const { at, line } = await asked(t, 'ruth at example'), again = await line.next('wait') as any;
  assert.equal(again.for, 'email'); assert.equal(again.problem, 'email');
  await line.send({ t: 'email', name: '  ', address: RUTH }); assert.deepEqual(await line.next('wait'), { t: 'wait', link: 'Lyrics team', station: 'Grace Chapel', for: 'email' }, 'no name');
  await line.send({ t: 'email', name: 'Ruth', address: 'rut@example.com' }); assert.equal((await line.next('wait') as any).address, 'rut@example.com');
  await line.send({ t: 'email', name: 'Ruth', address: ' RUTH@example.com ' }); const wait = await line.next('wait') as any; assert.equal(wait.address, RUTH); assert.equal(wait.resend, MINUTE);
  await line.send({ t: 'code', code: await sentTo(at) }); await line.next('welcome');
});

test('someone without the email can ask at the computer', async t => {
  const { at, line, phone } = await asked(t, STRANGER); await line.next('wait'); const tab = await phone.reload().hello(); await tab.next('wait');
  await line.send({ t: 'desk' }); const wait = await line.next('wait') as any; assert.equal(wait.for, 'approval'); assert.equal((await tab.next('wait') as any).number, wait.number);
  const [card, ...more] = (await at.view()).requests; assert.equal(more.length, 0); assert.equal(card.email, STRANGER); assert.equal(card.listed, false); assert.equal(card.name, 'Ruth');
  assert.equal(card.number, wait.number);
  await at.answer(true); await line.next('welcome'); await tab.next('welcome');
  const [known] = (await at.view()).links[0].phones; assert.equal(known.letIn, 'operator'); assert.equal(known.email, undefined, 'nobody confirmed that address');
});

test('without email a link for chosen people works through the computer', async t => {
  await t.test('when the cloud said so', async t => {
    const at = await testStation(t, { started: false }); at.cloud.email = false; at.station.start(); const link = await at.link({ who: 'people', people: [RUTH] });
    await until('the cloud was asked', () => at.cloud.passes); await settle();
    const line = await at.phone('Ruth', link).hello(); assert.equal((await line.next('wait')).for, 'email'); await line.send({ t: 'email', name: 'Ruth', address: RUTH });
    const next = await line.next('wait'); assert.equal(next.for, 'approval', 'no code screen first'); const view = await at.view(); assert.equal(view.email, false);
    assert.equal(view.requests[0].listed, true); assert.equal(at.cloud.codes.length, 0);
  });
  await t.test('when an email fails', async t => {
    const errors = t.mock.method(console, 'error', () => {}), { at, line } = await asked(t, 'rut@example.com'); assert.equal((await line.next('wait')).for, 'code');
    at.cloud.broken.add('emailCode'); await line.send({ t: 'email', name: 'Ruth', address: RUTH }); assert.equal((await line.next('wait')).for, 'code');
    assert.equal((await line.next('wait')).for, 'approval');
    assert.ok(errors.mock.calls.every(call => !JSON.stringify(call.arguments).includes('ruth')), 'the address stays out of the log');
    // From now on everyone is sent there, on the list or not, until an email went out again.
    const other = await at.phone('Eve', { url: (await at.view()).links[0].url }).hello(); await other.next('wait'); await other.send({ t: 'email', name: 'Eve', address: STRANGER });
    await other.next('wait'); assert.equal((await other.next('wait')).for, 'approval');
  });
  await t.test('when there is no internet', async t => {
    const { at, line } = await asked(t, 'rut@example.com'); await line.next('wait'); at.relay.set({ state: 'offline', issue: 'internet' }); at.cloud.broken.add('emailCode');
    t.mock.method(console, 'error', () => {});
    for (const [name, address] of [['Ruth', RUTH], ['Eve', STRANGER]]) {
      const other = await at.phone(name, { url: (await at.view()).links[0].url }).hello({ path: 'local', accept: at.local.wiring.accept }); await other.next('wait');
      await other.send({ t: 'email', name, address }); assert.equal((await other.next('wait')).for, 'code'); assert.equal((await other.next('wait')).for, 'approval');
    }
  });
  await t.test('when one address had too many codes', async t => {
    const { at, line } = await asked(t); await line.next('wait');
    for (let count = 0; count < 4; count++) { await at.time.forward(MINUTE, 10_000); await line.send({ t: 'resend' }); assert.equal((await line.next('wait')).for, 'code'); }
    await at.time.forward(MINUTE, 10_000); await line.send({ t: 'resend' }); assert.equal((await line.next('wait')).for, 'approval'); assert.equal(at.cloud.codes.length, 5);
  });
});

test('whoever is taken off the list has to go', async t => {
  const { at, link, line, phone } = await asked(t); await line.next('wait'); await line.send({ t: 'code', code: await sentTo(at) }); await line.next('welcome'); await line.next('state');
  const eve = await at.phone('Eve', link).hello(); await eve.next('wait'); await eve.send({ t: 'email', name: 'Eve', address: STRANGER }); await eve.next('wait'); await eve.send({ t: 'desk' });
  await eve.next('wait'); await at.answer(true); await eve.next('welcome');
  await at.api('PATCH', `/${link.id}`, { people: ['ADA@example.com'] }); assert.deepEqual(await line.next('bye'), { t: 'bye', reason: 'removed' });
  assert.equal(eve.closed, false, 'the operator let this one in');
  const back = await (phone as Phone).reload().hello(); assert.equal((await back.next('wait')).for, 'email', 'it can try again');
  await at.api('PATCH', `/${link.id}`, { people: ['ada@example.com', RUTH] }); assert.equal((await phone.reload().join()).heard[0].t, 'welcome', 'and is back as soon as the list says so');
});
