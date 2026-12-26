import net from 'node:net';

/** Refuses to start a development service on a port that is taken, and leaves whatever uses it alone. */
export async function assertLocalPortAvailable(port, label) {
  const probe = net.createServer();
  try {
    await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen({ port, host: '127.0.0.1', exclusive: true }, resolve); });
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error(`${label} port ${port} is already in use. Stop the existing Lumen development command first; no running process was changed.`);
    throw new Error(`${label} could not use local port ${port} (${error.code ?? 'unavailable'}).`);
  } finally { if (probe.listening) await new Promise(resolve => probe.close(resolve)); }
}
