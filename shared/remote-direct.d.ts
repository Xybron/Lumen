import type { RemoteEngine } from './remote-control.js';

// What the station and Studio's engine page say to each other on /studio/remote, about phones that are
// connected straight to this computer. The page makes one RTCPeerConnection for each of them.
//
//   station: open ──▶ page: offer ──▶ station: answer    ice, both ways    OPEN frame ──▶ DATA, both ways
//
// These messages are JSON text. What a phone and the station say to each other is binary and passes through
// unread, in the numbered frames of remote-link.js: OPEN when the phone's data channel opened, DATA, and
// CLOSE from either side when that connection is over, whether or not it ever opened.
//
// When this socket closes, the page closes all its phones' connections and connects again. Both ends are
// programs on one computer, so it only closes when one of them stopped, or when a newer engine page took
// over (code 4001, and the older page stays away). A connection the station can't end must not stay, because
// someone's access may end, and what was lost on the way breaks its encryption anyway. The phones go on
// through the relay and ask for a new connection by themselves.

/** Pictures on a phone's screen, or carried by its connection. */
export interface RemoteShown { program: boolean; scenes: boolean }

/** Station to page. `phone` numbers connections: it counts up and never comes again. */
export type RemotePeerOrder =
  /** `tiles`: the phone may see the scenes, so its connection has a track for them. */
  | { t: 'open'; phone: number; tiles: boolean; pictures: RemoteShown; ice: RTCIceServer[] }
  | { t: 'answer'; phone: number; u: number; sdp: string }
  | { t: 'ice'; phone: number; candidate: RTCIceCandidateInit }
  /** Look for a way again, without starting over. */
  | { t: 'restart'; phone: number }
  | { t: 'show'; phone: number; pictures: RemoteShown }
  | { t: 'inside'; phone: number; inside: boolean };

/** Page to station. */
export type RemotePeerReport =
  /** `u` numbers the offers of one connection. The first video in it is Program, the second the scenes. */
  | { t: 'offer'; phone: number; u: number; sdp: string; pictures: RemoteShown; full: boolean }
  | { t: 'ice'; phone: number; candidate: RTCIceCandidateInit }
  | { t: 'rest'; rest: RemoteEngine['rest'] };
