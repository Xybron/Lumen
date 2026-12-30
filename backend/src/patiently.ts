/** On Windows a virus scanner or a backup can have a file open for a moment, often one saved an
 * instant ago, and refuses the next change to it until it lets go. It stands alone, without
 * paths.js, so anything may import it before the data folder is chosen. */
export async function patiently<T>(run: () => Promise<T>, waits = process.platform === 'win32' ? [50, 100, 250, 500] : []): Promise<T> {
  for (const ms of waits) {
    try { return await run(); }
    catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException | undefined)?.code ?? '')) throw error; }
    await new Promise(resolve => { setTimeout(resolve, ms); });
  }
  return run();
}
