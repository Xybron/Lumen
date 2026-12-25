import worker, { Station as Real, TurnBudget } from '../../src/index.js';

// The real relay, except that a phone can make the next thing in the object fail, with an error that quotes the
// worst there is: 13 bytes break the message itself, 14 the next arrival, 15 the next alarm. And its rate limits
// or its objects are out of order for whoever says so, or an error gets out.
const down = { limit: async () => { throw new Error('The limiter is down.'); } }, lost = { getByName: name => { throw new Error(`${name} can't be reached.`); } };
export default {
  fetch(request, env, context) {
    if (request.headers.has('not-caught')) context.waitUntil(Promise.reject(new Error('Too late for the relay.')));
    return worker.fetch(request, { ...env, ...request.headers.has('no-limits') ? { ADDRESS: down, ROUTE: down } : {}, ...request.headers.has('no-objects') ? { STATION: lost } : {} });
  },
};
export { TurnBudget };
export class Station extends Real {
  /** Each place has its own, because the alarm can ring between any two of them. */
  failing = false; door = false; alarms = false;
  times = new Proxy({ proof: 10_000, answer: 3_000, station: 25_000, phone: 6000, sweep: 300, gone: 1000, again: 1000 }, {
    get: (times, name) => { if (this.failing) { this.failing = false; throw new Error(`${this.ctx.id.name} has no ${name}`); } return times[name]; },
  });
  async fetch(request) { this.failing = this.door; this.door = false; return super.fetch(request); }
  async webSocketMessage(ws, message) {
    if (message.byteLength === 14) { this.door = true; return; }
    if (message.byteLength === 15) { this.alarms = true; return; }
    this.failing = message.byteLength === 13;
    await super.webSocketMessage(ws, message);
  }
  async alarm() { this.failing = this.alarms; this.alarms = false; await super.alarm(); }
}
