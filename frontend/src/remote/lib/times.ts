// Every wait of the phone's connection, in milliseconds and in one place. Tests pass shorter ones.
export const TIMES = {
  /** Connecting takes long, and the page says so. A form stays through a break; anything else gives way after `patient`. */
  slow: 8000, patient: 3000,
  /** The first part of a break shows nothing. After `lost` nobody should wait for it any more. */
  quiet: 1500, lost: 20_000,
  /** Safari with Private Relay can take 6 seconds for a new socket. At the computer's own address see reload.ts. */
  open: 8000, openLocal: 5000,
  /** For the handshake, and for the station's answer at the door. */
  handshake: 8000, hello: 8000,
  /** Before each new socket. Every one varies a little, or all phones would come back in the same moment. */
  redial: [200, 1000, 2000, 4000, 8000, 10_000],
  /** Text pings, which only the relay hears. */
  text: 5000, textHidden: 20_000, textAnswer: 5000,
  /** Sealed pings, which the station answers: how often on a direct connection, and after how much silence on the others. */
  ping: 2000, silence: 15_000,
  /** How long an answer may take, and how long when there is a reason to doubt the connection. */
  answer: 3000, answerSoon: 1000,
  /** On a slow network every answer is late. After one more socket that nobody needed, the next one waits for a better reason.
   * All phones of a church are on that network, and share the 120 new sockets a minute that the relay takes from one address for one station. */
  spared: 30_000,
  /** The relay is called unreachable after this. */
  internet: 3000,
  /** A tap: sent again on another connection, given up for now, asked about once more. */
  tapAgain: 900, tapUnknown: 5000, tapLater: 8000,
  question: 8000,
  /** A direct connection: for the offer, to connect after the answer, to come back after a restart. */
  offer: 8000, connect: 4000, restart: 8000,
  /** The station ignores two calls for one within 2 seconds. */
  rtcGap: 2500,
  /** Between tries once both ways failed. */
  rtcRetry: [5000, 15_000, 60_000],
  /** Pictures: how often to look, when one counts as standing, when to look for a way again, when to start over. */
  look: 500, moving: 1500, still: 2000, stillMore: 3000,
  /** An hour without a touch. */
  idle: 3_600_000,
};
export type Times = typeof TIMES;
