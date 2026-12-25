import worker, { Station as Real, TurnBudget } from '../../src/index.js';

// The real relay, except that a station can find out whether its object slept: everything in memory is gone then,
// so the one that wakes up has another name.
export default worker;
export { TurnBudget };
export class Station extends Real {
  life = crypto.randomUUID();
  async webSocketMessage(ws, message) { if (message === 'life') ws.send(JSON.stringify({ t: 'life', life: this.life })); else await super.webSocketMessage(ws, message); }
}
