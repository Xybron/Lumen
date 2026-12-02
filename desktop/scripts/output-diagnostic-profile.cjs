// Loaded only by the disposable source diagnostic, never by the shipped app.
const { Session } = require('node:inspector');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const path = require('node:path');

if (typeof process.send !== 'function') throw new Error('The diagnostic profiler requires its parent IPC channel');
const session = new Session();
session.connect();
const post = (method) => new Promise((resolve, reject) => session.post(method, (error, result) => error ? reject(error) : resolve(result)));
const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
let previousCpu = process.cpuUsage(), previousLoop = performance.eventLoopUtilization(), previousAt = performance.now();
const report = () => {
  const now = performance.now(), cpu = process.cpuUsage(), loop = performance.eventLoopUtilization();
  process.send?.({ diagnostic: 'backend-loop', elapsedMs: now - previousAt,
    cpuMs: (cpu.user + cpu.system - previousCpu.user - previousCpu.system) / 1000,
    utilization: performance.eventLoopUtilization(loop, previousLoop).utilization,
    longestDelayMs: delay.max / 1e6, p99DelayMs: delay.percentile(99) / 1e6 });
  previousAt = now; previousCpu = cpu; previousLoop = loop; delay.reset();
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
    const totals = new Map();
    for (let i = 0; i < profile.samples.length; i++) {
      const frame = nodes.get(profile.samples[i])?.callFrame;
      const key = `${frame?.functionName || '(anonymous)'} ${path.basename(frame?.url || '')}:${(frame?.lineNumber ?? -1) + 1}`;
      totals.set(key, (totals.get(key) || 0) + profile.timeDeltas[i]);
    }
    process.send?.({ diagnostic: 'backend-profile', durationMs: (profile.endTime - profile.startTime) / 1000,
      hotspots: [...totals].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([frame, microseconds]) => ({ frame, milliseconds: microseconds / 1000 })) });
  } catch (error) { process.send?.({ diagnostic: 'backend-profile', error: error.message }); }
  finally { session.disconnect(); }
});
