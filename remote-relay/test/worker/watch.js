// Stands where Cloudflare's log is. The test harness shows what the relay says, but not an error that nobody caught,
// and Cloudflare writes that one down beside the address.
export default {
  /** @param {{ event: any, exceptions: { name: string, message: string }[] }[]} events */
  tail(events) {
    for (const { event, exceptions } of events) for (const { name, message } of exceptions) console.error('not caught:', name, message, event?.request?.url ?? '');
  },
};
