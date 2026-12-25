import assert from "node:assert/strict";
import test from "node:test";
import { cardLabel } from "../src/services/cardLabel.ts";

const mail = { subject: "Invoice", snippet: "Please pay", isRead: false, isStarred: true, hasAttachments: true, hasCalendarInvite: false };

test("a screen reader hears what the row shows with icons and weight", () => {
  assert.equal(cardLabel(mail, "Ann", "10:21 AM"), "Unread, Ann, 10:21 AM, Invoice, Please pay, has attachments, starred");
});

test("a plain read message says no more than its text", () => {
  const plain = { subject: "", snippet: null, isRead: true, isStarred: false, hasAttachments: false };
  assert.equal(cardLabel(plain, "Ann", "Yesterday"), "Ann, Yesterday, No subject");
});
