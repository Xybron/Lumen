import { randomInt } from 'node:crypto';

const START = randomInt(2 ** 40);
/** Milliseconds, for judging how old a tap is. It doesn't jump when the computer's time is corrected
 * during a service. The random start keeps a tap from before a restart from looking new. */
export const stationClock = () => START + Math.round(performance.now());
