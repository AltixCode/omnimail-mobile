import { test } from "node:test";
import assert from "node:assert/strict";
import { notificationIntent, unreadInboxCount, badgeCountToApply, DEFAULT_ACTION } from "../src/services/notificationIntent.ts";

const response = (actionIdentifier: string, content: Record<string, unknown>) => ({
  actionIdentifier,
  notification: { request: { identifier: "n1", content } },
});

test("a tap opens the message", () => {
  assert.deepEqual(notificationIntent(response(DEFAULT_ACTION, { data: { messageId: "m1" } })), {
    type: "open",
    messageId: "m1",
    notificationId: "n1",
    key: `n1:${DEFAULT_ACTION}`,
  });
});

test("each action button maps to its action", () => {
  for (const action of ["reply", "mark_read", "archive", "trash"]) {
    assert.equal(notificationIntent(response(action, { data: { messageId: "m1" } }))?.type, action);
  }
});

test("a background task payload carries the data as a JSON string", () => {
  const intent = notificationIntent(response("archive", { dataString: '{"messageId":"m2"}' }));
  assert.equal(intent?.messageId, "m2");
});

test("test pushes, unknown actions and broken payloads do nothing", () => {
  assert.equal(notificationIntent(response(DEFAULT_ACTION, { data: { type: "test" } })), null);
  assert.equal(notificationIntent(response("dance", { data: { messageId: "m1" } })), null);
  assert.equal(notificationIntent(response("archive", { dataString: "{nope" })), null);
  assert.equal(notificationIntent(null), null);
  assert.equal(notificationIntent({ data: {} }), null);
});

test("the app icon badge counts unread inbox mail of accounts that notify", () => {
  const folder = (path: string, specialUse: string | null, unreadCount: number) => ({ path, specialUse, unreadCount });
  const accounts = [
    { id: "a", folders: [folder("INBOX", "\\Inbox", 3), folder("Spam", "\\Junk", 9)] },
    { id: "b", folders: [folder("INBOX", null, 2)] },
    { id: "muted", folders: [folder("INBOX", "\\Inbox", 50)] },
    { id: "empty" },
  ];
  assert.equal(unreadInboxCount(accounts, ["muted"]), 5);
  assert.equal(unreadInboxCount([], []), 0);
});

test("no sound is named 'default': Android reads that as a missing custom file", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/services/notifications.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /sound:\s*"default"/);
});

test("a zero badge is never set on Android: it would clear every notification", () => {
  assert.equal(badgeCountToApply("android", 0), null);
  assert.equal(badgeCountToApply("android", 3), 3);
  assert.equal(badgeCountToApply("ios", 0), 0);
});
