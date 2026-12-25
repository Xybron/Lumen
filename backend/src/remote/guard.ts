/** Runs what a phone, a socket or a timer set off. An error ends that one thing, through `failed`,
 * and never the station, which may be streaming a service. */
export function guard<A extends unknown[]>(what: string, run: (...values: A) => unknown, failed?: () => void): (...values: A) => void {
  const problem = (error: unknown) => {
    console.error(`[remote] ${what}:`, error);
    try { failed?.(); } catch (second) { console.error(`[remote] ${what}, while ending it:`, second); }
  };
  return (...values) => { try { Promise.resolve(run(...values)).catch(problem); } catch (error) { problem(error); } };
}
