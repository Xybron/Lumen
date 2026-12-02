// Loaded only by the disposable source diagnostic, never by the shipped app.
const { Session } = require('node:inspector');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const path = require('node:path');
const os = require('node:os');
const { Socket } = require('node:net');

if (typeof process.send !== 'function') throw new Error('The diagnostic profiler requires its parent IPC channel');
const session = new Session();
session.connect();
const post = (method) => new Promise((resolve, reject) => session.post(method, (error, result) => error ? reject(error) : resolve(result)));
const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
let previousCpu = process.cpuUsage(), previousLoop = performance.eventLoopUtilization(), previousAt = performance.now();
const systemTimes = () => os.cpus().reduce((total, cpu) => {
  total.idle += cpu.times.idle;
  total.all += Object.values(cpu.times).reduce((sum, time) => sum + time, 0);
  return total;
}, { idle: 0, all: 0 });
let previousSystem = systemTimes(), slowWrites = 0;
// Diagnostic-only wrappers identify TCP versus DevTools pipes without logging
// payloads, addresses or credentials. Preserve the original write/callback.
for (const operation of ['_write', '_writev']) {
  const original = Socket.prototype[operation];
  Socket.prototype[operation] = function (...args) {
    const started = performance.now();
    try { return original.apply(this, args); }
    finally {
      const elapsedMs = performance.now() - started;
      if (elapsedMs >= 250 && slowWrites++ < 24) process.send?.({ diagnostic: 'slow-socket-write', operation, elapsedMs,
        transport: this._handle?.constructor?.name,
        stationConnection: this.localPort === Number(process.env.PORT),
        stack: new Error().stack.split('\n').slice(2, 9).map(line => line.replace(/(?:[A-Za-z]:)?[^ ()]*[\\/]/g, '')) });
    }
  };
}
const report = () => {
  const now = performance.now(), cpu = process.cpuUsage(), loop = performance.eventLoopUtilization(), system = systemTimes();
  process.send?.({ diagnostic: 'backend-loop', elapsedMs: now - previousAt,
    cpuMs: (cpu.user + cpu.system - previousCpu.user - previousCpu.system) / 1000,
    systemBusy: 1 - (system.idle - previousSystem.idle) / Math.max(1, system.all - previousSystem.all), priority: os.getPriority(),
    utilization: performance.eventLoopUtilization(loop, previousLoop).utilization,
    longestDelayMs: delay.max / 1e6, p99DelayMs: delay.percentile(99) / 1e6 });
  previousAt = now; previousCpu = cpu; previousLoop = loop; previousSystem = system; delay.reset();
};
const timer = setInterval(report, 10000);
timer.unref();
const started = post('Profiler.enable').then(() => post('Profiler.start'));
process.on('message', async message => {
  if (message !== 'finish-output-profile') return;
  clearInterval(timer); report(); delay.disable();
  try {
    await started;
    const { profile } = await post('Profiler.stop');
    const nodes = new Map(profile.nodes.map(node => [node.id, node]));
    const parents = new Map(profile.nodes.flatMap(node => (node.children ?? []).map(child => [child, node.id])));
    const frameName = id => {
      const frame = nodes.get(id)?.callFrame;
      return `${frame?.functionName || '(anonymous)'} ${path.basename(frame?.url || '')}:${(frame?.lineNumber ?? -1) + 1}`;
    };
    const totals = new Map();
    for (let i = 0; i < profile.samples.length; i++) {
      let id = profile.samples[i];
      const chain = [];
      for (let depth = 0; id && depth < 5; depth++, id = parents.get(id)) chain.push(frameName(id));
      const key = chain.join(' <- ');
      totals.set(key, (totals.get(key) || 0) + profile.timeDeltas[i]);
    }
    process.send?.({ diagnostic: 'backend-profile', durationMs: (profile.endTime - profile.startTime) / 1000,
      hotspots: [...totals].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([frame, microseconds]) => ({ frame, milliseconds: microseconds / 1000 })) });
  } catch (error) { process.send?.({ diagnostic: 'backend-profile', error: error.message }); }
  finally { session.disconnect(); }
});
