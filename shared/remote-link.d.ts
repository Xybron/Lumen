export const REMOTE_PROTOCOL: 1;
export type RemoteLinkErrorCode = 'invalid' | 'timeout' | 'closed' | 'station-mismatch' | 'version';
export class RemoteLinkError extends Error { constructor(code: RemoteLinkErrorCode, message: string, version?: number); readonly code: RemoteLinkErrorCode; /** The version the other side speaks, with code 'version'. */ readonly version?: number }

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean;
export function toBase64Url(bytes: Uint8Array): string;
export function fromBase64Url(text: string): Uint8Array;

export interface RemoteLinkParts { station: Uint8Array; secret: Uint8Array }
export function createLinkSecret(): Uint8Array;
/** What goes after the # in a link. */
export function encodeRemoteLink(parts: RemoteLinkParts): string;
export function decodeRemoteLink(fragment: string | null | undefined): (RemoteLinkParts & { route: string }) | null;
export function isRemoteRoute(value: unknown): value is string;
/** The name a phone keeps one link's things under: 12 characters that say nothing about the link. */
export function ticketNameOf(link: RemoteLinkParts): Promise<string>;
/** What the phone keeps, sealed with the link's secret, for a cookie. */
export function sealTicket(link: RemoteLinkParts, value: unknown): Promise<string>;
/** Null for a ticket of another link, or one that was changed. */
export function openTicket(link: RemoteLinkParts, text: string): Promise<unknown>;

export interface SavedStationKey { privateKey: string; publicKey: string }
export interface StationKey { publicKey: Uint8Array; id: Uint8Array; route: string; sign(bytes: Uint8Array): Promise<Uint8Array> }
export function stationIdOf(publicKey: Uint8Array): Promise<Uint8Array>;
export function createStationKey(): Promise<SavedStationKey>;
export function openStationKey(saved: SavedStationKey): Promise<StationKey>;
export function signRelayChallenge(key: StationKey, host: string, nonce: string): Promise<string>;
export function checkRelayChallenge(proof: { host: string; route: string; nonce: string; publicKey: string; signature: string }): Promise<boolean>;

/** An ordered, reliable byte channel. The transport calls received() and ended(). */
export class RemotePipe {
  constructor(transport: { send(bytes: Uint8Array): void; close(reason: string): void });
  readonly closed: boolean;
  send(bytes: Uint8Array): void;
  close(reason?: string): void;
  received(bytes: Uint8Array): void;
  ended(reason?: string): void;
  read(reader: ((bytes: Uint8Array) => void) | null, closer: ((reason: string) => void) | null): void;
}
/** JSON objects, encrypted and in order. Anything else that arrives ends the connection. */
export class SecureChannel {
  private constructor();
  readonly closed: boolean;
  listen(onmessage: (value: unknown) => void, onclose?: ((reason: string) => void) | null): void;
  /** True once the message is with the connection, false if the connection has ended. */
  send(value: unknown): Promise<boolean>;
  close(reason?: string): void;
}
export function connectAsPhone(pipe: RemotePipe, options: { station: Uint8Array; timeoutMs?: number }): Promise<SecureChannel>;
export function acceptAsStation(pipe: RemotePipe, options: { key: StationKey; timeoutMs?: number }): Promise<SecureChannel>;

export const RelayFrame: { readonly OPEN: 1; readonly DATA: 2; readonly CLOSE: 3 };
export type RelayFrameKind = 1 | 2 | 3;
export function encodeRelayFrame(kind: RelayFrameKind, phone: number, payload?: Uint8Array): Uint8Array;
export function decodeRelayFrame(frame: Uint8Array | ArrayBuffer): { kind: RelayFrameKind; phone: number; payload: Uint8Array } | null;
