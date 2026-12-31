import { shallowReactive } from 'vue';
import type { RemoteAction, RemoteArea, RemoteSections } from '../../../../shared/remote-control.js';
import type { RemoteClient, RemoteOutcome, RemotePictures, RemoteStage } from '../types';
import { CHURCH, PLACES } from './data';
import { createPictures, type Shot } from './pictures';
import { createStation } from './station';

type Open<T> = { -readonly [K in keyof T]: T[K] };
export interface Call { what: string; with: unknown[]; at: number }

/** A RemoteClient without a connection. A person can play with it, and a test sets what it likes:
 * every method leaves a note in `calls`, and `outcomes` answers the next taps instead of the station. */
export function createFake() {
  const calls: Call[] = [], outcomes: RemoteOutcome[] = [], note = (what: string, ...args: unknown[]) => { calls.push({ what, with: args, at: performance.now() }); };
  const video = () => Object.assign(document.createElement('video'), { muted: true, playsInline: true }), program = video(), tiles = video();
  const pictures: Open<RemotePictures> = { state: 'on', why: null, program, tiles, moving: { program: true, tiles: true }, blocked: false, nearby: false, allowNearby() { note('allowNearby'); fake.pictures({ nearby: false }); }, retry: () => note('retry pictures') };
  const put = <N extends keyof RemoteSections>(name: N, value: RemoteSections[N] | undefined) => { const { [name]: _, ...rest } = client.sections; client.sections = value === undefined ? rest : { ...rest, [name]: value }; };
  const station = createStation(() => client.sections, put);
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const busy = (stage: RemoteStage) => { if ('busy' in stage) client.stage = { ...stage, busy: true }; };

  const client: Open<RemoteClient> = shallowReactive<Open<RemoteClient>>({
    stage: { at: 'connecting', slow: false }, title: null, me: null, sections: {}, connection: 'on', path: 'direct', inside: true, internet: true, level: .4, pictures, asleep: false,
    wake() { note('wake'); client.asleep = false; },
    join(name) { note('join', name); busy(client.stage); setTimeout(() => { client.stage = { at: 'approval', number: 42 }; }, fake.delay); },
    email(name, address) { note('email', name, address); busy(client.stage); setTimeout(() => { client.stage = address.includes('@') ? { at: 'code', busy: false, problem: null, address, resendAt: Date.now() + 60_000 } : { at: 'email', busy: false, problem: 'email' }; }, fake.delay); },
    code(code) { note('code', code); const { stage } = client; busy(stage); setTimeout(() => { if (code === '123456') fake.enter(); else if (stage.at === 'code') client.stage = { ...stage, problem: 'code' }; }, fake.delay); },
    resend: () => note('resend'), askComputer() { note('askComputer'); client.stage = { at: 'approval', number: 42 }; },
    again() { note('again'); client.stage = { at: 'approval', number: 43 }; }, retry: () => note('retry'),
    now: () => Date.now(),
    async act(action) {
      note('act', action);
      const forced = outcomes.shift();
      await wait(fake.delay); await fake.kept;
      if (forced) return forced;
      if (client.connection !== 'on') return { ok: false, why: 'offline', message: '' };
      const held = station.held(action);
      if (held) return { ok: false, why: 'held', message: '', ...held };
      const why = station.run(action);
      return why ? { ok: false, why, message: '' } : { ok: true };
    },
    async ask(question) {
      note('ask', question); await wait(fake.delay);
      if (fake.trouble) throw new Error(fake.trouble);
      return station.answer(question) as never;
    },
    async takeOver(area) { note('takeOver', area); await wait(fake.delay); const forced = outcomes.shift(); if (forced) return forced; put(`hold:${area}`, { phone: 'me', name: 'Ruth' }); return { ok: true }; },
    look: view => note('look', view), leave() { note('leave'); client.sections = {}; client.stage = { at: 'connecting', slow: false }; }, close: () => note('close'),
  });
  /** What a scene shows now, with the words of its channel. */
  const shot = (id: string, name: string, at: number): Shot => {
    const { look, channel } = PLACES.find(place => place.id === id) ?? PLACES[at % PLACES.length], now = channel ? client.sections[`channel:${channel}`] : undefined;
    return { look, name, words: now?.live && !now.hidden ? now.live.text : '' };
  };
  const shots = () => (client.sections.scenes ?? []).map(({ id, name }, at) => shot(id, name, at));
  const drawn = createPictures(program, tiles, shots, () => { const { sceneId, name } = client.sections.program ?? { sceneId: null, name: '' }; return sceneId ? shot(sceneId, name, (client.sections.scenes ?? []).findIndex(({ id }) => id === sceneId)) : null; });

  const fake = {
    client, calls, outcomes, station, put, drawn: drawn.control,
    /** How long the station takes, what a test makes it wait for besides, and what every question answers while something is wrong. */
    delay: 40, kept: Promise.resolve() as Promise<unknown>, trouble: '',
    acts: () => calls.filter(({ what }) => what === 'act').map(({ with: [action] }) => action as RemoteAction),
    pictures(to: Partial<RemotePictures>) { client.pictures = { ...client.pictures, ...to }; },
    enter(areas: RemoteArea[] = ['scenes', 'scripture', 'lyrics', 'notes'], scenes = 7) {
      Object.assign(client, { title: { link: 'Sunday team', station: CHURCH.name, logo: CHURCH.logo }, me: { id: 'me', name: 'Ruth' }, connection: 'on', internet: true, asleep: false });
      fake.pictures({ state: 'on', why: null, moving: { program: true, tiles: true }, blocked: false, nearby: false });
      client.sections = station.start(areas, scenes); client.stage = { at: 'in' };
    },
    areas(areas: RemoteArea[]) { put('link', { ...client.sections.link!, areas }); },
    hold(area: RemoteArea, name: string | null) { put(`hold:${area}`, name === null ? null : { phone: name === 'Ruth' ? 'me' : name, name }); },
  };
  return fake;
}
export type Fake = ReturnType<typeof createFake>;
