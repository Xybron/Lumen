import { watch } from 'vue';
import { toast } from 'vue-sonner';
import { useAccessStore } from '@/stores/access';
import { formatClock, formatDay, formatProTime } from '@/lib/pro-time';

const THRESHOLDS = [2 * 3600, 30 * 60];
/** Warns while Pro time is in use: at 2 hours and 30 minutes left, when it runs out, and when the free budget pauses Cloud features. */
export function useProTimeAlerts() {
  const access = useAccessStore();
  const warned = new Set<number>();
  let overtime = false, paused: boolean | null = null;
  watch(() => access.status?.proTime ?? null, time => {
    if (!time) { warned.clear(); overtime = false; paused = null; return; }
    for (const limit of THRESHOLDS) if (time.remainingSeconds > limit) warned.delete(limit);
    const due = THRESHOLDS.filter(limit => time.remainingSeconds <= limit && !warned.has(limit));
    if (due.length && time.inUse && time.remainingSeconds > 0) {
      for (const limit of THRESHOLDS) if (time.remainingSeconds <= limit) warned.add(limit);
      toast.warning(`${formatProTime(time.remainingSeconds)} of Pro time left`, { description: 'What’s running now won’t be cut off. Upgrade in Settings → Account & billing to keep Pro without limits.', duration: 12000 });
    }
    if (time.overtime && !overtime) toast.warning('Your free Pro time has run out', {
      description: `What’s running can finish${time.graceEndsAt ? `, until ${formatClock(time.graceEndsAt)}` : ''}. Starting Listen, Remote Control or AI again needs Lumen Pro.`, duration: 20000 });
    overtime = time.overtime;
    if (paused === false && time.cloudPaused) toast.info(`Free Cloud listening and AI are paused until ${formatDay(time.cloudResumesAt)}`, { description: 'Local listening and Remote Control still work, and your Pro time is unchanged.', duration: 12000 });
    paused = time.cloudPaused;
  }, { immediate: true });
}
