import { shallowReactive } from 'vue';
import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import { decodeRemoteLink } from '../../../../shared/remote-link.js';
import type { RemoteClient, RemotePictures, RemoteStage } from '../types';
import { Awake } from './awake';
import { capable } from './capable';
import { lookAtDevice } from './device';
import { Direct } from './direct';
import { Internet } from './internet';
import { Pictures } from './pictures';
import { TIMES, type Times } from './times';
import { Visit } from './visit';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Network = EventTarget & { type?: string };
const OFFLINE = 'This phone isn’t connected.';
/** An icon on the Home Screen opens the page without the browser around it. */
const fromIcon = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Everything behind the phone's screens. It reads the link from the address and connects by itself. */
export function createRemoteClient(options: { times?: Partial<Times> } = {}): RemoteClient {
  const times = { ...TIMES, ...options.times }, { hash } = location, link = decodeRemoteLink(hash), local = document.documentElement.dataset.path === 'local';
  const over = new AbortController(), listen = (target: EventTarget, name: string, run: () => void) => target.addEventListener(name, run, { signal: over.signal });
  const works = capable(), stage: RemoteStage = !works ? { at: 'browser' } : link ? { at: 'connecting', slow: false } : { at: 'link', icon: fromIcon() };
  const elements = new Pictures(() => sync());
  const pictures = shallowReactive<Mutable<RemotePictures>>({
    state: 'starting', why: null, program: elements.program, tiles: elements.tiles, moving: { program: false, tiles: false }, blocked: false, nearby: false,
    allowNearby: () => direct?.allowNearby(), retry: () => direct?.retry(),
  });
  const client: Mutable<RemoteClient> = shallowReactive<Mutable<RemoteClient>>({
    stage, title: null, me: null, sections: {}, connection: 'quiet', path: local ? 'local' : 'internet', inside: local, internet: true, level: 0, pictures, asleep: false,
    wake() { client.asleep = false; awake?.here(); look(); },
    join: name => visit?.answer({ t: 'name', name }), email: (name, address) => visit?.answer({ t: 'email', name, address }), code: code => visit?.answer({ t: 'code', code }),
    resend: () => visit?.answer({ t: 'resend' }), askComputer: () => visit?.answer({ t: 'desk' }), again: () => visit?.answer({ t: 'again' }), retry: () => visit?.retry(),
    now: () => visit?.now() ?? null,
    act: action => visit?.act(action) ?? Promise.resolve({ ok: false, why: 'offline', message: OFFLINE }),
    ask: question => visit?.ask(question) ?? Promise.reject(new Error(OFFLINE)),
    takeOver: area => client.act({ do: 'hold', area, take: true }), look: view => visit?.look(view), leave: () => { void visit?.leave(); },
    close() { over.abort(); visit?.close(); direct?.close(); awake?.close(); internet.close(); },
  });
  // Another link, put into the address by hand or opened by an app that keeps its page: a page load is the way to start over.
  listen(window, 'hashchange', () => { if (location.hash !== hash && decodeRemoteLink(location.hash)) location.reload(); });

  const internet = new Internet(times.internet, () => sync());
  /** seen: someone looks at the page. aside: the browser put it away, maybe for good. network: the phone is on another one.
   * back: someone just came back, and nobody knows yet whether the direct connection outlived it. */
  let seen = true, aside = false, network = false, back = false, hiddenAt = 0;
  const usable = works ? link : null, device = lookAtDevice();
  const visit = usable && new Visit({ link: usable, url: `${location.origin.replace(/^http/, 'ws')}/v1/phone/${usable.route}`, local, device: device.then(({ name }) => name), times }, {
    show(stage) { client.stage = stage; sync(); }, changed: () => sync(), direct: message => direct!.hear(message),
  });
  const direct = visit && new Direct({ pictures: elements, local, android: device.then(({ android }) => android) }, {
    send: message => visit.send(message), pipe: pipe => visit.open(pipe, 'direct'), kept: () => visit.kept!, changed: () => sync(),
  }, times);
  const awake = visit && new Awake({ touched() { if (!client.asleep) elements.play(true); }, slept() { client.asleep = true; look(); } }, times.idle);

  /** The screens see only this copy. */
  function sync() {
    if (!visit || !direct || !awake || over.signal.aborted) return;
    const { lanes, sockets, sections: { values: sections }, health, kept } = visit, path = lanes.open?.path ?? client.path;
    internet.set(local || sockets.station === true);
    // Once the station can be asked. A dead connection is made again and not repaired: the station may have given it up.
    if (lanes.answered && back && lanes.direct !== 'asked') { const dead = lanes.direct === 'silent'; back = false; network &&= !dead; if (dead) direct.moved(true); }
    if (lanes.answered && network && !back) { network = false; direct.moved(); }
    direct.set({ engine: aside ? undefined : sections.engine, relay: lanes.socket, seen, scenes: visit.view.scenes, silent: lanes.direct === 'silent' });
    awake.keep(seen && client.stage.at === 'in');
    Object.assign(pictures, { state: direct.state, why: direct.why, moving: direct.moving, blocked: elements.blocked, nearby: direct.nearby });
    Object.assign(client, { title: kept?.title ?? null, me: visit.me, sections, connection: health.connection, path, inside: path === 'local' || path === 'direct' && direct.inside, internet: internet.on, level: visit.meter.level });
  }
  /** Someone may have come or gone. */
  function look() {
    const now = !document.hidden && !client.asleep && !aside;
    if (!visit || now === seen) return;
    seen = now;
    if (now) {
      back = true; network ||= Date.now() - hiddenAt > REMOTE_LIMITS.returnMs;
      // What broke while nobody looked was not the internet's fault.
      internet.set(true); elements.play(false);
    } else hiddenAt = Date.now();
    visit.see(now, now && network);
  }
  /** From where browsers keep pages for the Back button. Some only say that the page is visible. */
  function shown() { const was = aside; aside = false; look(); if (was) visit!.start(); }
  const moved = () => { network = true; if (seen) visit!.moved(); };
  if (visit) {
    listen(document, 'visibilitychange', () => { if (document.hidden) { look(); return; } client.asleep = false; awake!.here(); shown(); });
    listen(window, 'pagehide', () => { aside = true; look(); visit.stop(); });
    listen(window, 'pageshow', shown);
    listen(window, 'online', moved);
    // It also speaks up when only its guess about the speed changed.
    const connection = (navigator as { connection?: Network }).connection;
    let type = connection?.type;
    if (connection) listen(connection, 'change', () => { if (connection.type !== type) { type = connection.type; moved(); } });
    visit.start(); look();
  }
  return client;
}
