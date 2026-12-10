// Pure policy and privacy helpers for crash reporting. No React Native
// imports, so it can be tested with plain node.

/** `https://host/api/messages?query=x` → `https://host/api/messages`. */
export function stripQuery(url: unknown): unknown {
  if (typeof url !== "string") return url;
  const i = url.search(/[?#]/);
  return i === -1 ? url : url.slice(0, i);
}

/**
 * Test error reports are a development-only diagnostic. Showing or running them
 * in release builds lets end users or store reviewers send synthetic crashes to
 * production CrashPatch / ErrorTrack.
 */
export function canSendTestErrorReport(isDev: boolean, trackingEnabled: boolean): boolean {
  return Boolean(isDev && trackingEnabled);
}

export function sendTestErrorReportWith(opts: {
  isDev: boolean;
  trackingEnabled: boolean;
  captureException: (err: Error) => string | undefined;
}): string | undefined {
  if (!canSendTestErrorReport(opts.isDev, opts.trackingEnabled)) return undefined;
  try {
    throw new Error("OmniMail test error report");
  } catch (e) {
    return opts.captureException(e as Error);
  }
}
