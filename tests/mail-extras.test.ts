import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PREFERENCES, mergePreferences, parsePreferences } from "../src/services/preferences.ts";
import { snoozeOptions } from "../src/services/snooze.ts";
import { containsSignature, forwardedAttachments, forwardedBody, signatureHtml, withSignature } from "../src/services/composerExtras.ts";
import { swipeSpec } from "../src/services/swipe.ts";
import { safeFileName } from "../src/services/files.ts";

test("preferences ignore bad values and keep good ones", () => {
  const next = mergePreferences(DEFAULT_PREFERENCES, { theme: "dark", swipeLeft: "bogus", undoSendSeconds: 7, previewLines: 0 });
  assert.equal(next.theme, "dark");
  assert.equal(next.previewLines, 0);
  assert.equal(next.swipeLeft, "archive");
  assert.equal(next.undoSendSeconds, 5);
});

test("broken or missing stored preferences give the defaults", () => {
  assert.deepEqual(parsePreferences("{not json"), DEFAULT_PREFERENCES);
  assert.deepEqual(parsePreferences(null), DEFAULT_PREFERENCES);
});

test("templates without a name or id are dropped", () => {
  const next = mergePreferences(DEFAULT_PREFERENCES, {
    templates: [{ id: "a", name: " Hi ", body: "x" }, { id: "b", name: "", body: "x" }, null],
  });
  assert.deepEqual(next.templates, [{ id: "a", name: "Hi", body: "x" }]);
});

test("snooze offers this weekend only Monday to Thursday, and next week is always a later Monday", () => {
  const thursday = new Date(2026, 11, 10, 7, 0);
  assert.deepEqual(snoozeOptions(thursday).map((o) => o.id), ["later", "tomorrow", "weekend", "next-week"]);
  const monday = new Date(2026, 11, 14, 9, 0);
  const next = snoozeOptions(monday).at(-1)!.until;
  assert.equal(next.getDay(), 1);
  assert.equal(next.getDate(), 21);
  assert.deepEqual(snoozeOptions(new Date(2026, 11, 12)).map((o) => o.id), ["later", "tomorrow", "next-week"]);
});

test("a signature is escaped, added once, and an empty one adds nothing", () => {
  assert.equal(signatureHtml("  "), "");
  assert.equal(signatureHtml("<b>Sam</b>"), "<p>-- <br>&lt;b&gt;Sam&lt;/b&gt;</p>");
  const body = withSignature("<p>Hello</p>", "Kind regards,\nSam");
  assert.equal(body, "<p>Hello</p><p><br></p><p>-- <br>Kind regards,<br>Sam</p>");
  assert.equal(containsSignature(body, "Kind regards,\nSam"), true);
  assert.equal(containsSignature("<p>Kind regards, Sam</p>", "Kind regards,\nSam"), false);
});

test("a forwarded block names the original and never carries its markup into the headers", () => {
  const out = forwardedBody({
    fromName: "Eve <x>",
    fromAddress: "eve@example.test",
    date: "2026-12-10T07:48:00.000Z",
    subject: "Hi & bye",
    bodyHtml: null,
    bodyText: "line <one>\nline two",
  });
  assert.match(out, /Forwarded message/);
  assert.match(out, /Eve &lt;x&gt; &lt;eve@example\.test&gt;/);
  assert.match(out, /Hi &amp; bye/);
  assert.match(out, /line &lt;one&gt;<br>line two/);
  assert.match(forwardedBody({ fromAddress: "a@b.c", date: "bad", bodyHtml: "<table></table>" }), /<table><\/table>/);
});

test("forwarding keeps real attachments and skips images shown inline", () => {
  const out = forwardedAttachments(
    [
      { id: "1", filename: "a.pdf", contentType: "application/pdf", size: 5 },
      { id: "2", filename: "logo.png", contentType: "image/png", size: 5, contentId: "<logo@x>" },
    ],
    '<img src="cid:logo@x">',
  );
  assert.deepEqual(out.map((a) => a.sourceAttachmentId), ["1"]);
  assert.deepEqual(forwardedAttachments(undefined, null), []);
});

test("swipe actions say whether the row leaves the list", () => {
  assert.equal(swipeSpec("archive", { isRead: false, isStarred: false })!.removesRow, true);
  assert.equal(swipeSpec("read", { isRead: false, isStarred: false })!.label, "Read");
  assert.equal(swipeSpec("read", { isRead: true, isStarred: false })!.label, "Unread");
  assert.equal(swipeSpec("star", { isRead: true, isStarred: true })!.label, "Unstar");
  assert.equal(swipeSpec("snooze", { isRead: true, isStarred: false })!.removesRow, false);
  assert.equal(swipeSpec("none", { isRead: true, isStarred: false }), null);
});

test("attachment file names cannot leave the cache folder", () => {
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("..\\..\\boot.ini"), "boot.ini");
  assert.equal(safeFileName("report #1?.pdf"), "report _1_.pdf");
  assert.equal(safeFileName("  ...  "), "attachment");
  assert.equal(safeFileName(""), "attachment");
  const long = safeFileName(`${"a".repeat(300)}.pdf`);
  assert.ok(long.length <= 120 && long.endsWith(".pdf"));
});
