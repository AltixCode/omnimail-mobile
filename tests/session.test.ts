import { test } from "node:test";
import assert from "node:assert/strict";
import { createSessionWatch } from "../src/services/session.ts";

const watch = (check: () => Promise<{ authenticated?: boolean }>) => {
  let expired = 0;
  return { session: createSessionWatch({ check, expire: async () => void expired++ }), count: () => expired };
};

test("a dead session is expired once, however many requests fail together", async () => {
  const w = watch(async () => ({ authenticated: false }));
  await Promise.all([w.session.verify(), w.session.verify(), w.session.verify()]);
  assert.equal(w.count(), 1);
});

test("a live session is kept, whatever caused the 401", async () => {
  const w = watch(async () => ({ authenticated: true }));
  await w.session.verify();
  assert.equal(w.count(), 0);
});

test("being offline or getting an odd reply never signs the user out", async () => {
  for (const check of [async () => Promise.reject(new Error("offline")), async () => ({})]) {
    const w = watch(check);
    await w.session.verify();
    assert.equal(w.count(), 0);
  }
});

test("a later expiry is noticed again", async () => {
  const w = watch(async () => ({ authenticated: false }));
  await w.session.verify();
  await w.session.verify();
  assert.equal(w.count(), 2);
});
