import test from "node:test";
import assert from "node:assert/strict";
import {
  appendPage,
  mergeRefreshedPage,
  restoreItem,
  createLatestOnly,
  syncInBackground,
} from "../src/services/inbox.ts";

const m = (id: string, minute: number) => ({
  id,
  date: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
});

test("appending a page drops rows already on screen", () => {
  const out = appendPage([m("c", 3), m("b", 2)], [m("b", 2), m("a", 1)]);
  assert.deepEqual(out.map((x) => x.id), ["c", "b", "a"]);
});

test("a refresh keeps older pages that were already loaded", () => {
  const loaded = [m("e", 5), m("d", 4), m("c", 3), m("b", 2), m("a", 1)];
  const page1 = [m("f", 6), m("e", 5), m("d", 4)];
  const out = mergeRefreshedPage(loaded, page1, 3);
  assert.deepEqual(out.map((x) => x.id), ["f", "e", "d", "c", "b", "a"]);
});

test("a refresh drops rows removed elsewhere from the first page", () => {
  const loaded = [m("e", 5), m("d", 4), m("c", 3), m("b", 2)];
  const page1 = [m("e", 5), m("c", 3), m("b", 2)];
  assert.deepEqual(mergeRefreshedPage(loaded, page1, 3).map((x) => x.id), ["e", "c", "b"]);
});

test("a short first page is the whole mailbox", () => {
  const out = mergeRefreshedPage([m("c", 3), m("b", 2), m("a", 1)], [m("c", 3)], 3);
  assert.deepEqual(out.map((x) => x.id), ["c"]);
  assert.deepEqual(mergeRefreshedPage([m("a", 1)], [], 3), []);
});

test("restoring a failed delete puts only that row back, where it was", () => {
  const removed = m("b", 2);
  const out = restoreItem([m("c", 3), m("a", 1)], removed, 1);
  assert.deepEqual(out.map((x) => x.id), ["c", "b", "a"]);
  assert.deepEqual(restoreItem(out, removed, 1).map((x) => x.id), ["c", "b", "a"]);
  assert.deepEqual(restoreItem([], removed, 9).map((x) => x.id), ["b"]);
});

test("only the newest request may apply its result", () => {
  const latest = createLatestOnly();
  const first = latest();
  const second = latest();
  assert.equal(first(), false);
  assert.equal(second(), true);
});

const noSleep = () => Promise.resolve();

test("a finished sync reloads once and never shows a syncing state", async () => {
  const calls: string[] = [];
  await syncInBackground({
    trigger: async () => ({ pending: false }),
    status: async () => assert.fail("no polling needed"),
    reload: async () => void calls.push("reload"),
    onSyncing: (v) => calls.push(`syncing:${v}`),
    sleep: noSleep,
  });
  assert.deepEqual(calls, ["reload"]);
});

test("a long sync is polled until it ends, then reloaded", async () => {
  const calls: string[] = [];
  let polls = 0;
  await syncInBackground({
    trigger: async () => ({ pending: true }),
    status: async () => ({ syncing: ++polls < 3 }),
    reload: async () => void calls.push("reload"),
    onSyncing: (v) => calls.push(`syncing:${v}`),
    sleep: noSleep,
  });
  assert.equal(polls, 3);
  assert.deepEqual(calls, ["syncing:true", "reload", "syncing:false"]);
});

test("polling gives up instead of spinning forever", async () => {
  let polls = 0;
  const seen: boolean[] = [];
  await syncInBackground({
    trigger: async () => ({ pending: true }),
    status: async () => {
      polls++;
      return { syncing: true };
    },
    reload: async () => {},
    onSyncing: (v) => seen.push(v),
    sleep: noSleep,
    maxPolls: 5,
  });
  assert.equal(polls, 5);
  assert.deepEqual(seen, [true, false]);
});

test("a server without a status endpoint ends the syncing state quietly", async () => {
  const seen: boolean[] = [];
  let reloads = 0;
  await syncInBackground({
    trigger: async () => ({ pending: true }),
    status: async () => {
      throw new Error("404");
    },
    reload: async () => void reloads++,
    onSyncing: (v) => seen.push(v),
    sleep: noSleep,
    maxPolls: 3,
  });
  assert.deepEqual(seen, [true, false]);
  assert.equal(reloads, 1);
});

test("a failed trigger clears nothing it did not set and rejects", async () => {
  const seen: boolean[] = [];
  await assert.rejects(
    syncInBackground({
      trigger: async () => {
        throw new Error("offline");
      },
      status: async () => ({ syncing: false }),
      reload: async () => {},
      onSyncing: (v) => seen.push(v),
      sleep: noSleep,
    }),
    /offline/,
  );
  assert.deepEqual(seen, []);
});
