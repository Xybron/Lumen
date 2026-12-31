import type {
  RemoteAction, RemoteAnswers, RemoteArea, RemoteEnd, RemoteFailure, RemoteLogo, RemotePath, RemoteQuestion, RemoteSections,
} from '../../../shared/remote-control';

// The contract between the phone page's connection (lib/) and its screens. Everything
// readonly here is reactive: lib/client.ts returns a shallowReactive object.

/** What fills the screen until the person is in. */
export type RemoteStage =
  /** The address has no complete link in it. `icon`: opened from the Home Screen, which lost it. */
  | { at: 'link'; icon: boolean }
  /** This browser lacks something the remote needs. */
  | { at: 'browser' }
  /** `slow` after 8 seconds. */
  | { at: 'connecting'; slow: boolean }
  /** Nothing to talk to yet. The page keeps trying by itself. `since` is Date.now() when that began:
   * after 20 seconds without the station, its link may have ended where nobody can say so. */
  | { at: 'away'; who: 'phone' | 'station'; since: number }
  | { at: 'name'; busy: boolean }
  | { at: 'email'; busy: boolean; problem: 'email' | null }
  /** `resendAt` is Date.now() when another code may be asked for. */
  | { at: 'code'; busy: boolean; problem: 'code' | 'expired' | null; address: string; resendAt: number }
  | { at: 'approval'; number: number }
  /** With slow-down and full the page asks again by itself at `againAt`. */
  | { at: 'refused'; reason: RemoteEnd; againAt: number | null }
  | { at: 'in' };

/** `message` is the station's. Show it only with why 'error'; the screens have their own words for the rest. */
export type RemoteOutcome =
  | { ok: true }
  /** offline: never sent. */
  | { ok: false; why: RemoteFailure | 'offline'; message: string; by?: string; area?: RemoteArea }
  /** Sent, but no answer came in 5 seconds. `later` says what happened once the station can be asked. It never rejects. */
  | { ok: false; why: 'unknown'; message: string; later: Promise<RemoteOutcome> };

export interface RemotePictures {
  /** off: the engine is not running. none: this phone can't get pictures; buttons still work. */
  readonly state: 'off' | 'starting' | 'on' | 'none';
  /** browser: this phone can't show live pictures at all, for example in Lockdown Mode. */
  readonly why: 'full' | 'network' | 'browser' | null;
  /** The two video elements, made once for the whole visit. The screens put them in place and never play,
   * pause, hide or replace them. Move them within one step: a video that leaves the page stops. */
  readonly program: HTMLVideoElement;
  /** Every scene in one picture, two across, in the order of sections.scenes. Cut the tiles out of it. */
  readonly tiles: HTMLVideoElement;
  /** New frames are arriving now. While false, what the element shows is old: never let it look live. */
  readonly moving: { readonly program: boolean; readonly tiles: boolean };
  /** The phone refused to play them until someone taps, for example in Low Power Mode. Any tap on the page tries again. */
  readonly blocked: boolean;
  /** Android has not allowed Chrome to reach devices nearby. Show Allow, and call allowNearby() from that tap. */
  readonly nearby: boolean;
  allowNearby(): void;
  retry(): void;
}

export interface RemoteClient {
  readonly stage: RemoteStage;
  /** The link's and the station's name, once known, and the church's logo if it has one; kept from the last visit. */
  readonly title: { link: string; station: string; logo?: RemoteLogo } | null;
  readonly me: { id: string; name: string } | null;
  readonly sections: Partial<RemoteSections>;
  /** While in. Taps count only while it is 'on'. `quiet` is a check, or the first 1.5 seconds of a break: show nothing. */
  readonly connection: 'on' | 'quiet' | 'reconnecting' | 'lost';
  readonly path: RemotePath;
  /** The connection stays inside the building, so it is fast and works without internet. */
  readonly inside: boolean;
  /** The public relay can be reached. False with a working direct path means the internet is down. */
  readonly internet: boolean;
  /** Main audio's level, 0 to 1. */
  readonly level: number;
  readonly pictures: RemotePictures;
  /** Nobody touched this phone for an hour. The page covers itself, so that a forgotten tablet costs nothing. */
  readonly asleep: boolean;
  /** Call it from the tap on that cover. */
  wake(): void;

  join(name: string): void;
  /** Also from the code screen, with a corrected address. */
  email(name: string, address: string): void;
  code(code: string): void;
  /** Another code to the same address. */
  resend(): void;
  /** No code came: ask the person at the computer instead. */
  askComputer(): void;
  /** Ask again after a refusal or no answer. */
  again(): void;
  /** Try to connect now. */
  retry(): void;
  /** The station's clock now, as `sections.workflow.at` counts. Null until it is known. Not reactive. */
  now(): number | null;
  /** Settles within about 5 seconds and never rejects. */
  act(action: RemoteAction): Promise<RemoteOutcome>;
  /** Rejects with an Error whose message can be shown. */
  ask<K extends RemoteQuestion['ask']>(question: Extract<RemoteQuestion, { ask: K }>): Promise<RemoteAnswers[K]>;
  /** Take an area over from someone else. Sends nothing live. */
  takeOver(area: RemoteArea): Promise<RemoteOutcome>;
  /** What is on screen now, so areas are kept and only needed pictures are sent. `scenes`: it shows scene pictures. */
  look(view: { areas: RemoteArea[]; scenes: boolean }): void;
  /** Leave and forget this phone. */
  leave(): void;
  close(): void;
}
