import type { RemoteArea, RemoteEnd, RemoteWorkflow } from '../../../../shared/remote-control.js';
import type { RemoteStage } from '../types';
import { CHURCH } from './data';
import type { Fake } from './fake-client';

const EVERY: RemoteArea[] = ['scenes', 'scripture', 'lyrics', 'notes', 'slides', 'audio'], STILL = { program: false, tiles: false };
const OPENING: RemoteWorkflow = { run: 'run-1', step: 2, name: 'Sunday opening', state: 'running', now: 'Church video', next: ['Welcome'], at: null };
const at = (stage: RemoteStage, known = true) => (fake: Fake) => { fake.client.title = known ? { link: 'Sunday team', station: CHURCH.name, logo: CHURCH.logo } : null; fake.client.stage = stage; };
const refused = (reason: RemoteEnd, wait: number | null = null) => at({ at: 'refused', reason, againAt: wait === null ? null : Date.now() + wait });
const inside = (then: (fake: Fake) => void = () => {}, areas?: RemoteArea[], scenes?: number) => (fake: Fake) => { fake.enter(areas, scenes); then(fake); };

/** Every state by name: open the page with `?case=` and one of these. */
export const cases: Record<string, (fake: Fake) => void> = {
  link: at({ at: 'link', icon: false }, false), icon: at({ at: 'link', icon: true }, false), browser: at({ at: 'browser' }, false),
  connecting: at({ at: 'connecting', slow: false }), first: at({ at: 'connecting', slow: false }, false), slow: at({ at: 'connecting', slow: true }),
  offline: at({ at: 'away', who: 'phone', since: Date.now() }), away: at({ at: 'away', who: 'station', since: Date.now() }), gone: at({ at: 'away', who: 'station', since: Date.now() - 21_000 }),
  name: at({ at: 'name', busy: false }), email: at({ at: 'email', busy: false, problem: null }), 'email-wrong': at({ at: 'email', busy: false, problem: 'email' }),
  code: at({ at: 'code', busy: false, problem: null, address: 'ruth@example.com', resendAt: Date.now() + 45_000 }), 'code-wrong': at({ at: 'code', busy: false, problem: 'code', address: 'ruth@example.com', resendAt: Date.now() }),
  'code-old': at({ at: 'code', busy: false, problem: 'expired', address: 'somebody.with.a.very.long.address@a-church-with-a-long-name.example.org', resendAt: Date.now() }),
  approval: at({ at: 'approval', number: 42 }), ended: refused('ended'), expired: refused('expired'), released: refused('released'), removed: refused('removed', 0), declined: refused('declined', 30_000), 'declined-for-good': refused('declined'),
  unanswered: refused('unanswered', 0), full: refused('full', 20_000), wait: refused('slow-down', 20_000), version: refused('version'),

  scenes: inside(), one: inside(() => {}, ['scenes'], 1), two: inside(() => {}, ['scenes', 'scripture'], 2), sixty: inside(() => {}, undefined, 60), none: inside(fake => { fake.put('scenes', []); fake.put('program', { sceneId: null, name: '', run: '' }); }),
  'no-logo': inside(fake => { fake.put('link', { ...fake.client.sections.link!, logo: undefined }); }, EVERY),
  every: inside(fake => { fake.put('engine', { state: 'on', recording: true, streaming: true, rest: null }); }, EVERY),
  workflow: inside(fake => { fake.put('workflow', { ...OPENING, at: Date.now() + 144_000 }); }, EVERY), 'workflow-next': inside(fake => { fake.put('workflow', { ...OPENING, now: 'The youth choir and the children’s choir together', next: ['A welcome with a very long name', 'Time is up on Stage screen', 'Music fades out'] }); }, EVERY),
  'workflow-paused': inside(fake => { fake.put('workflow', { ...OPENING, state: 'paused' }); }), 'workflow-done': inside(fake => { fake.put('workflow', { ...OPENING, state: 'done', now: 'Welcome', next: [] }); }),
  'engine-off': inside(fake => { fake.put('engine', { state: 'off', recording: false, streaming: false, rest: null }); fake.pictures({ state: 'off' }); }, EVERY),
  'no-pictures': inside(fake => fake.pictures({ state: 'none', why: 'network' }), EVERY), 'pictures-full': inside(fake => fake.pictures({ state: 'none', why: 'full' })), lockdown: inside(fake => fake.pictures({ state: 'none', why: 'browser' })),
  coming: inside(fake => fake.pictures({ state: 'starting', moving: STILL }), EVERY), rest: inside(fake => { fake.put('engine', { state: 'on', recording: false, streaming: true, rest: 'scenes' }); fake.pictures({ moving: { program: true, tiles: false } }); }, EVERY),
  blocked: inside(fake => fake.pictures({ blocked: true, moving: STILL })), nearby: inside(fake => fake.pictures({ nearby: true })), paused: inside(fake => fake.put('ready', { ok: false, reason: 'plan' })), nothing: inside(() => {}, []),
  held: inside(fake => { for (const area of EVERY) fake.hold(area, 'Daniel'); }, EVERY), asleep: inside(fake => { fake.client.asleep = true; }),
  reconnecting: inside(fake => { fake.client.connection = 'reconnecting'; fake.pictures({ moving: STILL }); }, EVERY), lost: inside(fake => { fake.client.connection = 'lost'; fake.pictures({ moving: STILL }); }, EVERY), outage: inside(fake => { fake.client.internet = false; }, EVERY),
  scripture: inside(() => {}, ['scripture']), empty: inside(fake => { fake.put('channel:songs', { ...fake.client.sections['channel:songs']!, setlist: [] }); for (const id of ['channel:sermon', 'channel:slides'] as const) fake.put(id, { ...fake.client.sections[id]!, live: null, list: '' }); }, ['lyrics', 'notes', 'slides', 'audio']),
  hidden: inside(fake => { fake.station.program('scripture'); fake.put('channel:bible', { ...fake.client.sections['channel:bible']!, hidden: true }); }, EVERY),
  speech: inside(fake => { fake.put('channel:sermon', { ...fake.client.sections['channel:sermon']!, onProgram: true, live: { key: 'speech', title: '', reference: '', text: 'And so we come to the third thing, which is patience.', speech: true } }); }, EVERY),
  muted: inside(fake => { fake.put('audio', { source: 'desk', name: 'A sound desk with a name that goes on and on', volume: 1, muted: true, masterMuted: true, status: 'missing' }); }, EVERY), silent: inside(fake => fake.put('audio', null), EVERY),
  'two-channels': inside(fake => { fake.put('channel:second', { ...fake.client.sections['channel:bible']!, id: 'second', name: 'Scripture, small hall', order: 4, live: null, hasScene: false }); }),
};
