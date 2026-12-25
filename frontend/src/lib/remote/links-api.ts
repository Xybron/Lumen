import type { RemoteLinks } from '../../../../shared/remote-control';
import { ApiError } from '../api';

export interface LinksRequest { path?: string; method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal; timeoutMs?: number }

/** Every answer is the station's whole new list. */
export async function requestLinks({ path = '', method = 'GET', body, signal, timeoutMs = 10_000 }: LinksRequest = {}): Promise<RemoteLinks> {
  // Two reasons to stop, joined by hand: iPads that stay on iPadOS 16 have no AbortSignal.any.
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), timeoutMs), leave = () => stop.abort();
  signal?.addEventListener('abort', leave);
  try {
    const response = await fetch(`/api/remote-links${path}`, { method, credentials: 'include', cache: 'no-store', signal: stop.signal,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const value = await response.json().catch(() => null);
    if (response.ok && Array.isArray(value?.links)) return value as RemoteLinks;
    throw new ApiError(typeof value?.error === 'string' ? value.error : 'Lumen had trouble with that. Please try again.', response.status);
  } catch (error) {
    if (stop.signal.aborted && !signal?.aborted) throw new ApiError('Lumen took too long to answer. Please try again.', 0);
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', leave); }
}
