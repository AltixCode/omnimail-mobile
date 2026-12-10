import { test } from "node:test";
import assert from "node:assert/strict";
import { holdSend } from "../src/services/heldSend.ts";
import { toastStore } from "../src/services/feedback.ts";

const clear = () => toastStore.get().forEach((t) => toastStore.dismiss(t.id));
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("undo cancels the send, hands back the draft and skips the later check", async () => {
  clear();
  let later: () => void = () => {};
  let checks = 0;
  let draft = "";
  holdSend({
    id: "s1",
    seconds: 5,
    subject: "Hello",
    undo: async () => ({ draftId: "d1" }),
    status: async () => (checks++, { status: "sent" }),
    onUndone: (id) => (draft = id),
    schedule: (fn) => (later = fn),
  });
  const held = toastStore.get().at(-1)!;
  assert.equal(held.action?.label, "Undo");
  assert.equal(held.duration, 5000);
  held.action!.onPress();
  await tick();
  assert.equal(draft, "d1");
  later();
  await tick();
  assert.equal(checks, 0);
  clear();
});

test("without undo, the outcome is reported after the window", async () => {
  for (const [status, kind] of [["sent", "success"], ["failed", "error"], ["pending", "warning"]] as const) {
    clear();
    let later: () => void = () => {};
    let wait = 0;
    holdSend({
      id: `s-${status}`,
      seconds: 10,
      subject: "Hello",
      undo: async () => ({ draftId: "x" }),
      status: async () => ({ status }),
      schedule: (fn, ms) => ((later = fn), (wait = ms)),
    });
    assert.equal(wait, 18000);
    later();
    await tick();
    assert.equal(toastStore.get().at(-1)!.kind, kind);
  }
  clear();
});
