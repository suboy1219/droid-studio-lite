const STORAGE_KEY = 'droid-studio-lite.install-url';

export function sanitizeInstallUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function loadCachedInstallUrl(): string {
  try {
    return sanitizeInstallUrl(window.localStorage.getItem(STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function cacheInstallUrl(raw: string): void {
  const value = sanitizeInstallUrl(raw);
  if (!value) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {}
}
