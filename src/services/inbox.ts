// Pure inbox list and sync logic (no React Native imports, so `npm test` runs it).

type Row = { id: string; date: string };

/** Adds the next page, skipping rows already shown (new mail shifts offsets). */
export function appendPage<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((row) => row.id));
  return [...current, ...next.filter((row) => !seen.has(row.id))];
}

/**
 * Applies a fresh first page without throwing away older pages the user has
 * already scrolled through. Anything newer than the page's last row that the
 * server no longer returns was moved or deleted, so it goes.
 */
export function mergeRefreshedPage<T extends Row>(current: T[], firstPage: T[], pageSize: number): T[] {
  const oldest = firstPage.at(-1);
  if (!oldest || firstPage.length < pageSize || current.length <= pageSize) return firstPage;
  const ids = new Set(firstPage.map((row) => row.id));
  return [...firstPage, ...current.filter((row) => !ids.has(row.id) && row.date <= oldest.date)];
}

/** Undoes an optimistic removal of one row without touching the others. */
export function restoreItem<T extends { id: string }>(current: T[], item: T, index: number): T[] {
  if (current.some((row) => row.id === item.id)) return current;
  const at = Math.min(Math.max(index, 0), current.length);
  return [...current.slice(0, at), item, ...current.slice(at)];
}

/**
 * Guards against out-of-order responses: call it before a request, then call
 * the returned function to ask whether that request is still the newest.
 */
export function createLatestOnly(): () => () => boolean {
  let sequence = 0;
  return () => {
    const mine = ++sequence;
    return () => mine === sequence;
  };
}

export interface BackgroundSync {
  trigger: () => Promise<{ pending?: boolean }>;
  status: () => Promise<{ syncing: boolean }>;
  reload: () => Promise<unknown>;
  onSyncing: (syncing: boolean) => void;
  sleep?: (ms: number) => Promise<void>;
  intervalMs?: number;
  maxPolls?: number;
}

/**
 * Runs a manual sync without holding the pull-to-refresh spinner. The server
 * answers early when mail is slow; this then polls until the sync ends (or it
 * gives up) and reloads the list.
 */
export async function syncInBackground({
  trigger,
  status,
  reload,
  onSyncing,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  intervalMs = 2500,
  maxPolls = 48,
}: BackgroundSync): Promise<void> {
  const { pending } = await trigger();
  if (!pending) {
    await reload();
    return;
  }
  onSyncing(true);
  try {
    for (let poll = 0; poll < maxPolls; poll++) {
      await sleep(intervalMs);
      const state = await status().catch(() => null);
      if (state && !state.syncing) break;
    }
    await reload();
  } finally {
    onSyncing(false);
  }
}
