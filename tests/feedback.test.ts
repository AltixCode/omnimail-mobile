// Run with `npm test` (Node's built-in TypeScript stripping; no extra deps).
import test from "node:test";
import assert from "node:assert/strict";
import {
  isRetryableStatus,
  retryWithBackoff,
  runAction,
  toastStore,
  setFailureReporter,
} from "../src/services/feedback.ts";

class FakeApiError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("isRetryableStatus: offline, timeout, conflict-in-progress, rate limit and 5xx retry; 4xx does not", () => {
  for (const s of [0, 408, 409, 425, 429, 500, 502, 503]) assert.equal(isRetryableStatus(s), true, String(s));
  for (const s of [400, 401, 403, 404, 422]) assert.equal(isRetryableStatus(s), false, String(s));
});

test("retryWithBackoff retries retryable errors and stops at the first success", async () => {
  let calls = 0;
  const waits: number[] = [];
  const r = await retryWithBackoff(
    async () => {
      calls++;
      if (calls < 3) throw new FakeApiError("down", 503, true);
      return "ok";
    },
    { delaysMs: [10, 20, 30], isRetryable: (e) => (e as FakeApiError).retryable, sleep: async (ms) => void waits.push(ms) },
  );
  assert.equal(r, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [10, 20]);
});

test("retryWithBackoff never retries a permanent error", async () => {
  let calls = 0;
  await assert.rejects(
    retryWithBackoff(
      async () => {
        calls++;
        throw new FakeApiError("bad password", 422, false);
      },
      { delaysMs: [1, 1], isRetryable: (e) => (e as FakeApiError).retryable, sleep: async () => {} },
    ),
  );
  assert.equal(calls, 1);
});

test("runAction shows a success toast with the result-specific text", async () => {
  const r = await runAction({
    label: "Archive",
    toastId: "ok-1",
    run: async () => 3,
    success: (n) => `Archived ${n}`,
    retryDelaysMs: [],
  });
  assert.equal(r, 3);
  const t = toastStore.get().find((x) => x.id === "ok-1");
  assert.equal(t?.kind, "success");
  assert.equal(t?.title, "Archived 3");
});

test("runAction failure: error toast with Retry, failure reported; Retry success calls onRetrySuccess", async () => {
  const reported: string[] = [];
  setFailureReporter((label, err) => reported.push(`${label}: ${(err as Error).message}`));
  let calls = 0;
  const finished: string[] = [];
  const first = await runAction({
    label: "Send message",
    toastId: "send-1",
    retryDelaysMs: [],
    isRetryable: (e) => (e as FakeApiError).retryable,
    run: async () => {
      calls++;
      if (calls === 1) throw new FakeApiError("Could not reach the mail server", 503, true);
      return "sent";
    },
    onRetrySuccess: (r) => finished.push(r),
  });
  assert.equal(first, undefined);
  assert.deepEqual(reported, ["Send message: Could not reach the mail server"]);
  const t = toastStore.get().find((x) => x.id === "send-1");
  assert.equal(t?.kind, "error");
  assert.equal(t?.action?.label, "Retry");

  t!.action!.onPress();
  await tick();
  await tick();
  assert.deepEqual(finished, ["sent"]);
  assert.equal(toastStore.get().find((x) => x.id === "send-1")?.kind, "success");
});

test("toastStore notifies subscribers and dismiss removes the toast", () => {
  let n = 0;
  const off = toastStore.subscribe(() => n++);
  const id = toastStore.show("info", "Hello");
  assert.ok(n >= 1);
  toastStore.dismiss(id);
  assert.equal(toastStore.get().some((t) => t.id === id), false);
  off();
});

test("a success toast can carry an action and then stays longer", async () => {
  let undone = 0;
  await runAction({
    label: "Archive",
    success: "Archived",
    toastId: "with-undo",
    successAction: { label: "Undo", onPress: () => void undone++ },
    run: async () => 1,
  });
  const shown = toastStore.get().find((t) => t.id === "with-undo")!;
  assert.equal(shown.action?.label, "Undo");
  assert.equal(shown.duration, 7000);
  shown.action!.onPress();
  assert.equal(undone, 1);
  assert.equal(toastStore.get().some((t) => t.id === "with-undo"), false, "it goes away once used");
});
