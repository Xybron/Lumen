export class SettingsError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Asks the station something for a settings page. Whatever goes wrong comes back as words that can be shown. */
export async function settingsRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...init, headers: { ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof value?.error === 'string' && value.error.length <= 300 && !/[<>\r\n]/.test(value.error) ? value.error : '';
    throw new SettingsError(detail || (response.status === 403 ? 'You do not have permission to change these settings.' : response.status === 401 ? 'Sign in to the station to continue.' : 'The station could not complete this request. Please try again.'), response.status);
  }
  if (!value) throw new Error('The station returned an incomplete response. Please try again.');
  return value as T;
}
