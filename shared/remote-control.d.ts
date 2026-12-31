import type { CueSelection } from './worship';

export const REMOTE_ORIGIN: string;
export const REMOTE_MESSAGES: 1;

// ── Areas ───────────────────────────────────────────────────────────────────
/** What a link can control. Every channel kind belongs to one area, or to none. */
export type RemoteArea = 'scenes' | 'scripture' | 'lyrics' | 'notes' | 'slides' | 'audio';
/** 'all' also covers areas a later version adds. */
export type RemoteAreas = 'all' | RemoteArea[];
export const REMOTE_AREAS: readonly RemoteArea[];
export const REMOTE_AREA_NAMES: Readonly<Record<RemoteArea, string>>;
export function remoteAreaOf(kind: string | undefined): RemoteArea | null;
export function remoteAreasOf(areas: RemoteAreas): RemoteArea[];
export function describeRemoteAreas(areas: RemoteAreas): string;

export const REMOTE_LIMITS: Readonly<{
  links: number; phones: number; waiting: number; waitingAll: number; people: number; name: number; device: number; pictures: number;
  known: number; forgetMs: number;
  search: number; searchWords: number;
  lateMs: number; holdAwayMs: number; holdLostMs: number; returnMs: number;
}>;
export function cleanRemoteName(value: unknown, limit?: number): string;

export type RemoteUntil = 'today' | 'week' | 'off';
/** Null for a link that lasts until someone turns it off. */
export function remoteEndsAt(until: RemoteUntil, now?: number): number | null;

// ── What the phone sees ─────────────────────────────────────────────────────
// The station pushes named sections. Each has a version, so a phone that reconnects or
// changes path says which versions it has and receives only the rest. A phone receives
// only the sections of the areas its link allows.
/** The church's logo, small enough to go along with a message. `tile` is the colour that belongs behind it, if it needs one. */
export interface RemoteLogo { image: string; tile: string | null }
export interface RemoteLinkInfo { name: string; station: string; logo?: RemoteLogo; areas: RemoteArea[]; endsAt: number | null }
/** Controls work while ok is true. Otherwise `message` says why, for a guest who can't fix it. */
export interface RemoteReady { ok: boolean; reason?: 'plan' | 'closed' | 'update' | 'release'; message?: string }
/** `rest`: the computer can't keep up, so phones get no scene pictures, or none at all, until it can. */
export interface RemoteEngine { state: 'off' | 'starting' | 'on' | 'error'; recording: boolean; streaming: boolean; rest: null | 'scenes' | 'all' }
/** `run` changes with every take, so a phone can say which Program it saw. Empty while Program is. */
export interface RemoteProgram { sceneId: string | null; name: string; run: string }
/** In Studio's order, all of them: the phone finds a scene's picture by its position. */
export interface RemoteScene { id: string; name: string; background: string; backgroundGradient?: string; editing?: true }
/** A phone, as other phones and the desk see it. `phone` is the same on every connection, page and link. */
export interface RemoteHolder { phone: string; name: string }
/** Who has an area now. One section each, so a phone only hears about the areas its link allows. */
export type RemoteHoldSections = { [A in RemoteArea as `hold:${A}`]: RemoteHolder | null };
export interface RemoteAudio { source: string; name: string; volume: number; muted: boolean; masterMuted: boolean; status: 'ready' | 'missing' | 'loading' | 'error' }
export interface RemoteLive {
  /** Names what is live: the verses, the song's part, the slide, or one piece of speech. It changes when
   * something else goes live, never because the text was hidden, shown again or sent again. */
  key: string;
  title: string; reference: string; text: string;
  selection?: CueSelection;
  slide?: string;
  /** Where a slide is within its note or presentation. */
  place?: { group: string; title: string; at: number; of: number };
  /** Words Lumen Listen put on screen. There is no next or previous. */
  speech?: true;
}
export interface RemoteChannel {
  id: string; name: string; kind: string; area: RemoteArea; order: number;
  live: RemoteLive | null; hidden: boolean;
  /** People can see this channel in Program now, unless it is hidden. */
  onProgram: boolean;
  /** Some scene shows this channel, so a phone with Scenes can put it on Program. Phones never add a scene. */
  hasScene: boolean;
  /** Changes when this channel's slides, songs or setlist do, so the phone asks for its lists again. */
  list: string;
  versionId?: string;
  setlist?: { id: string; title: string }[];
}
/** The workflow that is running on the computer, for phones with Scenes. Stations before 1.1.33 don't send it. */
export interface RemoteWorkflow {
  /** Which step the person sees, for Next. */
  run: string; step: number;
  name: string; state: 'running' | 'paused' | 'done';
  /** In words: what people see of it now, and what comes next, Program's first. */
  now: string; next: string[];
  /** The station's clock when it goes on by itself. Null while it waits for a person, or for a video to begin. */
  at: number | null;
}
export interface RemoteSections extends RemoteHoldSections {
  link: RemoteLinkInfo; ready: RemoteReady; engine: RemoteEngine; program: RemoteProgram;
  scenes: RemoteScene[]; audio: RemoteAudio | null; workflow?: RemoteWorkflow;
  [channel: `channel:${string}`]: RemoteChannel;
}
export type RemoteSectionName = keyof RemoteSections;

// ── What the phone can do ───────────────────────────────────────────────────
export type RemoteAction =
  /** `saw` is the program.run on the phone when the person tapped. */
  | { do: 'take'; scene: string; how: 'cut' | 'fade'; ms?: number; saw: string }
  | { do: 'show'; channel: string; item: CueSelection | { kind: 'slide'; id: string } }
  /** `from` is the live.key on the phone when the person tapped. */
  | { do: 'step'; channel: string; by: 1 | -1; from: string }
  | { do: 'hide'; channel: string; hidden: boolean }
  /** Puts the scene that shows this channel on Program. Needs Scenes as well. */
  | { do: 'program'; channel: string; how: 'cut' | 'fade'; ms?: number; saw: string }
  /** One thing at a time, so a late Mute never waits behind a newer volume. */
  | { do: 'audio'; source: string; muted: boolean }
  | { do: 'audio'; source: string; volume: number }
  /** Next, in the workflow that is running. `run` and `step` are the ones on the phone when the person tapped. Needs Scenes. */
  | { do: 'workflow'; run: string; step: number }
  /** Take an area over from whoever has it, or give it up. Sends nothing live. */
  | { do: 'hold'; area: RemoteArea; take: boolean };
/** What an action changes. For each phone and target only the newest tap counts: the page doesn't send an
 * older one again, and the station refuses it when it arrives late over another connection. */
export function remoteTargetOf(action: RemoteAction): string;
export type RemoteFailure =
  /** Someone else has this area. */ | 'held'
  /** Someone else changed it first. */ | 'changed'
  /** It took too long to arrive. */ | 'late'
  /** The scene, song, slide or channel is gone, or the list ended. */ | 'gone'
  /** The link no longer allows this area. */ | 'area'
  /** The engine is off, so Program can't change. */ | 'engine'
  /** `ready` is not ok. */ | 'paused'
  /** More is waiting than one phone may send. */ | 'busy'
  /** Anything else. Only here `message` is meant to be shown; the phone has its own words for the rest. */ | 'error';

export type RemoteQuestion =
  | { ask: 'versions' }
  | { ask: 'search'; channel: string; text: string; versionId?: string }
  | { ask: 'chapter'; channel: string; versionId: string; book: number; chapter: number }
  | { ask: 'recent'; channel: string }
  | { ask: 'pinned'; channel: string }
  | { ask: 'song'; channel: string; song: string }
  | { ask: 'groups'; channel: string }
  | { ask: 'slides'; channel: string; group: string };
export interface RemoteCue { title: string; text: string; selection: CueSelection }
export interface RemoteSongHit { id: string; title: string; line: string }
export interface RemoteGroup { id: string; title: string; count: number }
export interface RemoteSlide { id: string; title: string; text: string; heading?: true }
export interface RemoteAnswers {
  versions: { id: string; name: string }[];
  search: { cues: RemoteCue[]; choices: { label: string; text: string }[]; songs: RemoteSongHit[]; slides: (RemoteSlide & { group: string })[]; more: boolean };
  chapter: { title: string; cues: RemoteCue[]; before: { book: number; chapter: number } | null; after: { book: number; chapter: number } | null };
  recent: RemoteCue[];
  pinned: RemoteCue[];
  song: { id: string; title: string; sections: { id: string; label: string; text: string }[] };
  /** Newest note first. */
  groups: RemoteGroup[];
  slides: { group: RemoteGroup; slides: RemoteSlide[]; more: boolean };
}

// ── Messages, phone to station ──────────────────────────────────────────────
export type PhoneMessage =
  /** Always first on a connection. `page` is new for each page load; a second connection from the same page
   * joins the same visit. `token` is made and stored by the page before its first hello, one per station. It is
   * how the station knows this phone again, and it keeps only the token's hash.
   * With `have`, state comes on this connection from now on. A connection beside a working one leaves it out.
   * `n` counts hello, use and view together within one page. The station ignores what a lower one would change. */
  | { t: 'hello'; v: number; n: number; secret: string; page: string; token: string; device: string; name?: string; have?: Record<string, string> }
  | { t: 'name'; name: string }
  /** Also while a code is asked for: the address was wrong. */
  | { t: 'email'; name: string; address: string }
  | { t: 'code'; code: string }
  /** Another code to the same address. */
  | { t: 'resend' }
  /** No code came: let the person at the computer decide. */
  | { t: 'desk' }
  /** Ask to join again, after no answer or a refusal. */
  | { t: 'again' }
  /** Send state on this connection from now on. Always answered with a state, even an empty one. */
  | { t: 'use'; n: number; have: Record<string, string> }
  /** The state with this number was applied. */
  | { t: 'got'; n: number }
  /** What is on the phone's screen. Sent when it changes. */
  | { t: 'view'; n: number; visible: boolean; areas: RemoteArea[]; pictures: { program: boolean; scenes: boolean } }
  /** `id` is unique within one page load. A repeated one is answered again and never runs twice.
   * `at` is the station's clock when the person tapped, and rises with every tap. */
  | { t: 'do'; id: string; at: number; action: RemoteAction }
  | { t: 'ask'; id: string; question: RemoteQuestion }
  /** `n` numbers this page's direct connections. A new number replaces the one before it. `any` tries
   * every address at once. `internet` leaves out both sides' local addresses, for phones and networks
   * where touching those breaks the whole connection. */
  | { t: 'rtc-start'; n: number; via: 'any' | 'internet' }
  | { t: 'rtc-answer'; n: number; u: number; sdp: string }
  | { t: 'rtc-ice'; n: number; candidate: RTCIceCandidateInit }
  | { t: 'rtc-restart'; n: number }
  /** The path that was chosen, told when it changes. Only the phone can see that it stays inside the building. */
  | { t: 'rtc-path'; n: number; inside: boolean }
  | { t: 'rtc-end'; n: number }
  | { t: 'ping'; at: number }
  | { t: 'leave' };

// ── Messages, station to phone ──────────────────────────────────────────────
export type RemoteEnd =
  /** The link was turned off, replaced or deleted. */ | 'ended'
  /** Its time is up. */ | 'expired'
  | 'removed' | 'declined' | 'unanswered' | 'full'
  /** Too many tries: wait before the next one. */ | 'slow-down'
  /** The computer was released from its account. */ | 'released'
  /** The page speaks messages this station doesn't know, or the other way round. */ | 'version';
export type StationMessage =
  /** email: that is not an email address. */
  | { t: 'wait'; for: 'name' | 'email'; link: string; station: string; logo?: RemoteLogo; problem?: 'email' }
  /** `address` is what the person typed, `resend` how many milliseconds until another code may be asked for.
   * code: wrong code. expired: the code's ten minutes are over. */
  | { t: 'wait'; for: 'code'; link: string; station: string; logo?: RemoteLogo; address: string; resend: number; problem?: 'code' | 'expired' }
  /** `number` is also shown at the computer, so the right phone is let in. */
  | { t: 'wait'; for: 'approval'; link: string; station: string; logo?: RemoteLogo; number: number }
  /** The door is closed. `again` is how long to wait before asking again, or null when asking won't help. */
  | { t: 'refused'; reason: RemoteEnd; again: number | null }
  /** In. `name` may have a number: another phone that is in now has the same one.
   * `clock` is the station's own count of milliseconds, from a random start. It never jumps and is not the time of day. */
  | { t: 'welcome'; v: number; clock: number; phone: { id: string; name: string }; features: string[] }
  | { t: 'state'; n: number; set: { [name: string]: { v: string; d: unknown } }; drop: string[] }
  /** Sent after the state that shows what the action changed. */
  | { t: 'done'; id: string; ok: true }
  /** `area` is the one that is held, with why 'held'. */
  | { t: 'done'; id: string; ok: false; why: RemoteFailure; message: string; by?: string; area?: RemoteArea }
  | { t: 'answer'; id: string; ok: true; value: unknown }
  | { t: 'answer'; id: string; ok: false; message: string }
  /** `ice` is the phone's own list, never the engine's. `pictures` says which tracks this connection carries. `full` means other phones have all the pictures this computer can send. */
  | { t: 'rtc-offer'; n: number; u: number; sdp: string; ice: RTCIceServer[]; pictures: { program: boolean; scenes: boolean }; full?: true }
  | { t: 'rtc-ice'; n: number; candidate: RTCIceCandidateInit }
  | { t: 'rtc-off'; n: number; why: 'engine' | 'error' }
  /** Main audio's level, only over a direct or local connection. */
  | { t: 'level'; level: number }
  | { t: 'pong'; at: number; clock: number }
  | { t: 'bye'; reason: RemoteEnd };

// ── The desktop: /api/remote-links ──────────────────────────────────────────
// Every answer is the new RemoteLinks, except the certificate. Turning off, deleting, narrowing,
// removing and denying always work: without a plan, and while an update is required.
//   GET    /remote-links
//   POST   /remote-links                        RemoteLinkInput: make a link
//   PATCH  /remote-links/:id                    RemoteLinkChange: only what changes
//   POST   /remote-links/:id/replace            {phones}: a new address for the same link
//   DELETE /remote-links/:id
//   DELETE /remote-links/:id/phones/:phone      remove a phone; it has to be allowed again
//   POST   /remote-links/requests/:request      {allow}: the first answer counts, a later one gets 409
//   POST   /remote-links/check                  the dialog opened: ask for local access and look again
//   POST   /remote-links/new-key                another computer uses this one's key: end the links, start again
//   POST   /remote-links/local                  set up this computer's own address
//   GET    /remote-links/local/certificate      the certificate file a phone trusts once
export interface RemoteLinkInput {
  name: string; areas: RemoteAreas;
  /** 'link' lets anyone who has it ask to join; 'people' lets in only these addresses, after an emailed code. */
  who: 'link' | 'people'; people: string[];
  /** Ask at the computer before a new phone joins. */
  ask: boolean;
  until: RemoteUntil;
}
/** What to do with phones that nobody was asked about, when a link gets a new address or becomes one for
 * chosen people only. Phones let in at the computer, or by a code that still fits, stay either way. */
export type RemoteKeep = 'keep' | 'remove';
/** The end is worked out again only when `until` is sent, or when a link whose time was up is turned on.
 * When a change would put such phones out and `phones` is missing, the answer is 409 and nothing changes. */
export type RemoteLinkChange = Partial<RemoteLinkInput> & { on?: boolean; phones?: RemoteKeep; /** Let new phones ask again. */ quiet?: false };
/** operator: allowed at the computer. code: confirmed an address. open: nobody was asked. */
export type RemoteLetIn = 'operator' | 'code' | 'open';
/** direct: straight to the engine. internet: through the public relay. local: this computer's own address. */
export type RemotePath = 'direct' | 'internet' | 'local';
export interface RemotePhone {
  id: string; name: string; device: string; email?: string; letIn: RemoteLetIn;
  connected: boolean;
  /** same: the connection stays inside the building and works without internet. Null while it is away. */
  network: 'same' | 'internet' | null;
  /** The areas this phone holds now. */
  areas: RemoteArea[];
  joinedAt: number; seenAt: number;
}
export interface RemoteLink extends RemoteLinkInput {
  id: string; url: string;
  state: 'on' | 'off' | 'expired'; endsAt: number | null;
  createdAt: number; usedAt: number | null;
  /** Someone kept asking and was denied, so nobody new can ask until then. */
  quietUntil: number | null;
  phones: RemotePhone[];
}
export interface RemoteRequest {
  id: string; linkId: string; link: string; name: string; device: string; number: number; askedAt: number;
  /** On a link for chosen people. The phone is never told whether its address is on the list. */
  email?: string; listed?: boolean;
  /** Another phone that is in, or waiting, has the same name. */
  twin?: true;
}
/** Why phones can't use this computer's own address. Never guessed from the phone's side. */
export type RemoteLocalIssue = 'not-set-up' | 'no-network' | 'address-changed' | 'expired' | 'replaced' | 'damaged' | 'port-busy' | 'port-reserved';
/** Phones on the same network can open a link at the computer's own address, without internet, once they trust its certificate. */
export interface RemoteLocal {
  on: boolean; issue: RemoteLocalIssue | null; canSetUp: boolean;
  /** SHA-256 of the certificate a phone trusts once. */
  fingerprint: string | null;
  addresses: { address: string; hotspot: boolean; origin: string }[];
}
/** Why phones in the building can't connect straight to this computer. They still work through the internet. */
export type RemoteDirectIssue = 'mac-permission';
/** Why links can't be used now. `null` when they work, or when no link is on. */
export type RemoteIssue = 'internet' | 'service' | 'plan' | 'activation' | 'storage' | 'update' | 'other-computer';
export interface RemoteLinks {
  links: RemoteLink[]; requests: RemoteRequest[];
  service: { state: 'idle' | 'connecting' | 'on' | 'offline'; issue: RemoteIssue | null };
  /** Areas this station has something to control in. */
  areas: RemoteArea[];
  /** Codes can be emailed. Null while that isn't known yet. When they can't, the computer is asked about each phone instead. */
  email: boolean | null;
  direct: { issue: RemoteDirectIssue | null };
  /** Null on a station that can't offer it. */
  local: RemoteLocal | null;
}
