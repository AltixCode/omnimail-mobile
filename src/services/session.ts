/**
 * Decides whether the stored sign-in is still good. The server is asked before
 * signing anyone out, so a stray 401 or a lost connection never does.
 */
export function createSessionWatch({
  check,
  expire,
}: {
  check: () => Promise<{ authenticated?: boolean }>;
  expire: () => Promise<unknown>;
}) {
  let running: Promise<void> | null = null;
  return {
    verify(): Promise<void> {
      running ??= (async () => {
        const state = await check().catch(() => null);
        if (state?.authenticated === false) await expire();
      })().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
