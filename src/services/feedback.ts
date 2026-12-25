/**
 * Action feedback for the whole app: retry with backoff, a tiny toast store,
 * and runAction, which every user action goes through.
 *
 * - temporary failures (offline, timeout, 409 "send in progress", 429, 5xx, or
 *   a server answer marked `retryable`) are retried automatically while a
 *   toast says so;
 * - the outcome is always shown: a success toast, or an error toast with a
 *   Retry button;
 * - final failures are reported to the server's activity log, so Settings →
 *   Activity has the phone's side of the story too.
 *
 * No imports on purpose: this file runs under Node's test runner as is.
 */

export type ToastKind = "success" | "error" | "loading" | "info" | "warning";

export interface ToastAction {
  label: string;
  onPress: () => void;
}

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  description?: string;
  action?: ToastAction;
  /** ms; 0 = until dismissed. */
  duration: number;
}

export interface ToastOptions {
  id?: string;
  description?: string;
  action?: ToastAction;
  duration?: number;
}

const DEFAULT_DURATION: Record<ToastKind, number> = {
  success: 3500,
  info: 3500,
  warning: 7000,
  error: 0, // stays until read: it carries Retry
  loading: 0,
};

let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let counter = 0;

function emit() {
  for (const l of listeners) l();
}

function newId() {
  counter = (counter + 1) % 1_000_000;
  return `t${Date.now().toString(36)}${counter.toString(36)}`;
}

export const toastStore = {
  get(): Toast[] {
    return toasts;
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  show(kind: ToastKind, title: string, opts: ToastOptions = {}): string {
    const id = opts.id ?? newId();
    const t: Toast = {
      id,
      kind,
      title,
      description: opts.description,
      action: opts.action,
      duration: opts.duration ?? DEFAULT_DURATION[kind],
    };
    const i = toasts.findIndex((x) => x.id === id);
    // Newest last; at most 4 on screen.
    // (no Array#with: not guaranteed on this app's Hermes)
    toasts = (i >= 0 ? toasts.map((x, j) => (j === i ? t : x)) : [...toasts, t]).slice(-4);
    const prev = timers.get(id);
    if (prev) clearTimeout(prev);
    timers.delete(id);
    if (t.duration > 0 && kind !== "loading") {
      timers.set(
        id,
        setTimeout(() => toastStore.dismiss(id), t.duration),
      );
    }
    emit();
    return id;
  },
  dismiss(id: string) {
    const prev = timers.get(id);
    if (prev) clearTimeout(prev);
    timers.delete(id);
    const next = toasts.filter((t) => t.id !== id);
    if (next.length !== toasts.length) {
      toasts = next;
      emit();
    }
  },
};

export const toast = {
  success: (title: string, o?: ToastOptions) => toastStore.show("success", title, o),
  error: (title: string, o?: ToastOptions) => toastStore.show("error", title, o),
  info: (title: string, o?: ToastOptions) => toastStore.show("info", title, o),
  warning: (title: string, o?: ToastOptions) => toastStore.show("warning", title, o),
  loading: (title: string, o?: ToastOptions) => toastStore.show("loading", title, o),
  dismiss: (id: string) => toastStore.dismiss(id),
};

export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

/** True for errors that say a retry can help (ApiError.retryable). */
export function defaultIsRetryable(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { retryable?: unknown }).retryable === true);
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  opts: {
    delaysMs: number[];
    isRetryable?: (err: unknown) => boolean;
    onRetry?: (attempt: number, err: unknown, delayMs: number) => void;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const delay = opts.delaysMs[attempt];
      if (delay === undefined || !isRetryable(err)) throw err;
      opts.onRetry?.(attempt + 1, err, delay);
      await sleep(delay);
    }
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

type FailureReporter = (label: string, err: unknown, meta: { accountId?: string | null; correlationId?: string }) => void;
let reportFailure: FailureReporter = () => {};
/** Wired once at start-up to POST /api/logs (kept out of here to stay import-free). */
export function setFailureReporter(r: FailureReporter) {
  reportFailure = r;
}

export interface RunActionOptions<T> {
  /** Short verb phrase, e.g. "Archive". Used in toasts and logs. */
  label: string;
  run: () => Promise<T>;
  success?: string | ((result: T) => string | null) | null;
  successDescription?: (result: T) => string | undefined;
  /** A button on the success toast, e.g. Undo. The toast stays longer then. */
  successAction?: ToastAction | null;
  /** Spinner toast while running (for slow actions like Send). */
  loading?: string;
  retryDelaysMs?: number[];
  isRetryable?: (err: unknown) => boolean;
  accountId?: string | null;
  correlationId?: string;
  toastId?: string;
  onFinalFailure?: (err: unknown) => void;
  /** The toast's Retry succeeded after the first call already returned undefined. */
  onRetrySuccess?: (result: T) => void;
}

const ACTION_TOAST_MS = 7000;
const DEFAULT_DELAYS = [1500, 4000, 9000];

export async function runAction<T>(opts: RunActionOptions<T>): Promise<T | undefined> {
  const toastId = opts.toastId ?? newId();
  const delays = opts.retryDelaysMs ?? DEFAULT_DELAYS;
  if (opts.loading) toast.loading(opts.loading, { id: toastId });
  try {
    const result = await retryWithBackoff(opts.run, {
      delaysMs: delays,
      isRetryable: opts.isRetryable,
      onRetry: (attempt, err, delay) => {
        toast.loading(`${opts.label}: retrying (${attempt}/${delays.length})…`, {
          id: toastId,
          description: `${errorMessage(err)}. Trying again in ${Math.round(delay / 1000)}s.`,
        });
      },
    });
    const msg =
      typeof opts.success === "function" ? opts.success(result) : opts.success === undefined ? `${opts.label}: done` : opts.success;
    if (msg) {
      const action = opts.successAction;
      toast.success(msg, {
        id: toastId,
        description: opts.successDescription?.(result),
        ...(action && {
          duration: ACTION_TOAST_MS,
          action: {
            label: action.label,
            onPress: () => {
              toast.dismiss(toastId);
              action.onPress();
            },
          },
        }),
      });
    } else {
      toast.dismiss(toastId);
    }
    return result;
  } catch (err) {
    toast.error(`${opts.label} failed`, {
      id: toastId,
      description: errorMessage(err),
      action: {
        label: "Retry",
        onPress: () => {
          void runAction({ ...opts, toastId }).then((r) => {
            if (r !== undefined) opts.onRetrySuccess?.(r);
          });
        },
      },
    });
    try {
      reportFailure(opts.label, err, { accountId: opts.accountId, correlationId: opts.correlationId });
    } catch {
      // never let logging break the action
    }
    opts.onFinalFailure?.(err);
    return undefined;
  }
}

/**
 * Idempotency key for one outgoing message (crypto.randomUUID is not on every
 * Hermes build this app targets). Unique per user is all the server needs.
 */
export function newClientSendId(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `m-${Date.now().toString(36)}-${rand()}${rand()}`;
}
