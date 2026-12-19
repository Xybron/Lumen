/** "18 h 40 m", "35 m", "under a minute". */
export function formatProTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds / 60)), hours = Math.floor(total / 60), minutes = total % 60;
  if (seconds > 0 && total === 0) return 'under a minute';
  return hours ? `${hours} h${minutes ? ` ${minutes} m` : ''}` : `${minutes} m`;
}
export const formatClock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const formatDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
