import worker, { Station as Real, TurnBudget } from '../../src/index.js';

// The real relay with shorter times, for what would take minutes. Not too short, because this computer can be busy.
// Only an older station has an hour to answer: so what happens to a newcomer here, happens without waiting for that.
export default worker;
export { TurnBudget };
export class Station extends Real { times = { proof: 6000, answer: 3_600_000, station: 8000, phone: 12_000, sweep: 400, gone: 3000, again: 500 }; }
