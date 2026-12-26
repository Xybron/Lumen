import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Router } from 'express';
import type { RemotePipe, StationKey } from '../../../shared/remote-link.js';
import type { RemoteAction, RemoteAnswers, RemoteArea, RemoteDirectIssue, RemoteEngine, RemoteFailure, RemoteHolder, RemoteIssue, RemoteLocal, RemoteLogo, RemotePath, RemoteQuestion, RemoteReady } from '../../../shared/remote-control.js';

// How the parts of shared remote links fit together on the station:
//
//   relay, direct and local each turn a socket into pipes → door lets phones in → visits
//   carry messages → desk runs actions and keeps what phones see. links remembers them.
//
// An error in here ends one phone's connection, never the station, which is running a service:
// every socket handler, timer and promise nobody waits for goes through guard() in guard.ts.

/** A joined phone, as the desk sees it. */
export interface RemoteVisitor extends RemoteHolder {
  /** Read from the link each time, so a change applies at once. */
  areas(): ReadonlySet<RemoteArea>;
  /** Throws a ProductionError when this phone may no longer control anything. The desk calls
   * it again at the moment a change is saved. */
  check(): void;
}
/** `by` and `area` with why 'held': who has it, and which area it is. */
export type RemoteDone = { ok: true } | { ok: false; why: RemoteFailure; message: string; by?: string; area?: RemoteArea };
export interface RemoteSection { v: string; d: unknown; /** Null when every phone may see it. */ area: RemoteArea | null }

/** What phones see and do. Knows nothing about links, connections or pictures. */
export interface RemoteDesk {
  /** engine, program, scenes, audio, one hold:<area> and one channel:<id> each. */
  sections(): ReadonlyMap<string, RemoteSection>;
  /** Something in sections() changed. */
  subscribe(listener: () => void): () => void;
  /** Never throws. `at` is stationClock() when the person tapped. When it resolves, sections() already
   * shows what it changed. A phone that is told ok saw it happen. */
  act(visitor: RemoteVisitor, action: RemoteAction, at: number): Promise<RemoteDone>;
  /** Throws a ProductionError with words for the person. */
  ask<K extends RemoteQuestion['ask']>(visitor: RemoteVisitor, question: Extract<RemoteQuestion, { ask: K }>): Promise<RemoteAnswers[K]>;
  /** What a phone has on screen, all its pages together: visible when one of them is, with the areas of
   * the visible ones that their link allows. Null when its last page has gone. Not visible counts as gone
   * after holdLostMs, because someone who locked their phone isn't controlling anything. Keeps the desk awake. */
  look(phone: RemoteHolder, view: { visible: boolean; areas: RemoteArea[] } | null): void;
  /** Areas a phone holds now. */
  holding(phone: string): RemoteArea[];
  /** Areas with something to control on this station. */
  available(): Promise<RemoteArea[]>;
  /** Main audio's level, 0 to 1, or null without a main source or engine. */
  level(): number | null;
  close(): void;
}

/** Direct connections, made by Studio's engine page. */
export interface RemoteDirect {
  /** The engine page is connected and can make direct connections. */
  readonly ready: boolean;
  /** Pictures that phones don't get for now, because the engine fell behind. */
  readonly rest: RemoteEngine['rest'];
  subscribe(listener: () => void): () => void;
  /** Null when the engine is off. */
  open(options: RemoteDirectOptions): RemoteDirectPeer | null;
  /** /studio/remote, for the engine page only. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): void;
}
export interface RemotePictureChoice { program: boolean; scenes: boolean }
export interface RemoteDirectOptions {
  /** The phone's link allows Scenes, so this connection has the tiles track. */
  tiles: boolean;
  pictures: RemotePictureChoice;
  /** any: this computer's own addresses too. internet: none of them, on either side. */
  via: 'any' | 'internet';
  /** For the engine's side only. */
  ice: RTCIceServer[];
  onoffer(offer: { u: number; sdp: string; pictures: RemotePictureChoice; full: boolean }): void;
  oncandidate(candidate: RTCIceCandidateInit): void;
  /** The data channel opened. */
  onpipe(pipe: RemotePipe): void;
  /** Called once, unless close() came first. */
  onend(why: 'engine' | 'error'): void;
}
export interface RemoteDirectPeer {
  answer(u: number, sdp: string): void;
  candidate(candidate: RTCIceCandidateInit): void;
  restart(): void;
  show(pictures: RemotePictureChoice): void;
  /** The path stays inside the building, so pictures can be sharp. Light until this says so. */
  inside(on: boolean): void;
  close(): void;
}

/** STUN finds a phone's public address. TURN carries the pictures when nothing else works, and costs money. */
export interface RemoteIce { stun: RTCIceServer[]; turn: RTCIceServer[] }
/** The outbound connection to the public relay. */
export interface RemoteRelay {
  readonly service: { state: 'idle' | 'connecting' | 'on' | 'offline'; issue: RemoteIssue | null };
  subscribe(listener: () => void): () => void;
  /** Stay connected. True while a link is on, and for 14 days after the last one ended or was turned off,
   * so that someone who opens it hears that it ended. */
  want(on: boolean): void;
  /** Try now instead of waiting: a link was made, or the internet came back. */
  nudge(): void;
  /** Never throws; empty lists still work in the building. `who` is one page on a phone, or 'engine':
   * each has its own TURN password, so one can be taken back without the others. */
  ice(who: string): Promise<RemoteIce>;
  /** Take a TURN password back: the phone left, or may no longer be here. */
  forget(who: string): void;
  close(): Promise<void>;
}

/** Lumen's cloud, for an activated computer. */
export interface RemoteCloud {
  /** Proof for the relay that this route belongs to an activated computer. Phones let in before
   * `askAgainBefore` have to be allowed again: the way back for everyone if the phone page was ever tampered with. */
  pass(route: string): Promise<{ pass: string; expiresAt: number; email: boolean; askAgainBefore?: number }>;
  emailCode(message: { address: string; code: string }): Promise<void>;
}

/** The station's own HTTPS address, for phones on the same network. */
export interface RemoteLocalAccess {
  view(): Promise<RemoteLocal>;
  setUp(): Promise<void>;
  certificate(): Promise<Buffer | null>;
  /** Phones can find this computer somewhere else now, or not any more: another Wi-Fi, a cable, its own hotspot. */
  subscribe(listener: () => void): () => void;
  /** Listen while it is set up. Asked for as long as the relay is. */
  want(on: boolean): void;
  close(): Promise<void>;
}

/** A new connection from any transport. The door does the rest. It calls `admit` once the phone is
 * in, or waits for the operator: until then it is a stranger, and strangers have little room. */
export type AcceptRemotePipe = (pipe: RemotePipe, path: RemotePath, admit: () => void) => void;

// ── How index.ts puts the parts together ────────────────────────────────────
/** What a way in needs from the rest. Made again when the station's key is replaced. */
export interface RemoteWiring { key: StationKey; accept: AcceptRemotePipe }

/** Whether this computer's system lets Lumen reach phones in the building. */
export interface RemoteReach {
  readonly issue: RemoteDirectIssue | null;
  /** Asks for permission the first time, then tests. Never throws. */
  check(): Promise<void>;
}

export interface RemoteStationOptions {
  /** A private folder of its own. Links, phones and the station's key live here. */
  directory: string;
  /** The name phones see. */
  station(): string;
  /** The church's logo beside that name, if it has one. */
  logo?(): RemoteLogo | undefined;
  /** Whether phones may control Lumen now, and if not why, in words for a guest. */
  ready(): RemoteReady;
  /** Throws a ProductionError with words for the operator when the plan doesn't include this. Asked
   * before a link is made, turned on or widened and before a phone is let in, never before taking access away. */
  assertPlan(): void;
  /** Someone is looking at a joined phone. Called at least every 45 s while that is so, because it counts Pro time. */
  used(): void;
  /** The account that made a link may still run this whole station. */
  allowed(userId: string): boolean;
  /** Links, phones or requests changed: signed-in windows should read them again. */
  changed(): void;
  desk: RemoteDesk; direct: RemoteDirect; cloud: RemoteCloud; reach: RemoteReach;
  relay(wiring: RemoteWiring): RemoteRelay;
  /** Null on a station that can't have its own address. */
  local(wiring: RemoteWiring): RemoteLocalAccess | null;
  /** The time of day, for when links end. */
  now?(): number;
  /** stationClock(), for taps. */
  clock?(): number;
}
/** All of it, for server.ts. */
export interface RemoteStation {
  /** /remote-links, for signed-in people who may run the whole station. */
  readonly router: Router;
  /** Connect what the saved links need. Called once, when the station is listening. */
  start(): void;
  /** The internet is back: connect now, not after the next pause. */
  nudge(): void;
  /** release: links end, phones are forgotten and the key is replaced. reset: links are turned off. */
  released(reason: 'release' | 'reset'): Promise<void>;
  close(): Promise<void>;
}
