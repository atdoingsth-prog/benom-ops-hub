const PREFIX = 'benom_tab_state_v1:';

/**
 * Read a persisted sub-tab value from sessionStorage (per browser tab),
 * validated against an allowlist so stale/invalid values never break a view.
 */
export function readSavedTab<T extends string>(key: string, validValues: readonly T[]): T | null {
  try {
    const val = sessionStorage.getItem(PREFIX + key);
    if (val && (validValues as readonly string[]).includes(val)) {
      return val as T;
    }
  } catch {
    /* ignore storage restrictions */
  }
  return null;
}

/**
 * Persist a sub-tab value to sessionStorage so F5 / browser reload stays on
 * the exact sub-module the user is working in. Passing null/empty clears it
 * (e.g. when the user explicitly clicks Back to the sub-module launcher).
 */
export function writeSavedTab(key: string, value: string | null | undefined): void {
  try {
    if (!value) {
      sessionStorage.removeItem(PREFIX + key);
    } else {
      sessionStorage.setItem(PREFIX + key, value);
    }
  } catch {
    /* ignore storage restrictions */
  }
}
