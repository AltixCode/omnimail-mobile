import { test } from "node:test";
import assert from "node:assert/strict";
import { contentSecurityPolicy, linkAction, stripActiveContent } from "../src/services/emailHtml.ts";

test("scripts, handlers, frames, refreshes and base tags are removed from mail", () => {
  const dirty =
    '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example">' +
    '<p onclick="steal()" ONERROR=x()>Hi</p><script>alert(1)</script><SCRIPT src=x></SCRIPT>' +
    '<iframe src="https://evil.example"></iframe><object data="x"></object><a href="javascript:alert(1)">x</a>';
  const clean = stripActiveContent(dirty);
  assert.doesNotMatch(clean, /<script|<iframe|<object|<base|http-equiv|onclick|onerror|javascript:/i);
  assert.match(clean, /<p>Hi<\/p>/);
});

test("ordinary mail markup is left alone", () => {
  const html = '<table style="width:100%"><tr><td><a href="https://example.com/?on=1">Online = fine</a></td></tr></table>';
  assert.equal(stripActiveContent(html), html);
  assert.equal(stripActiveContent(""), "");
});

test("only our own script may run, and blocked images cannot be fetched", () => {
  const blocked = contentSecurityPolicy("abc123", false);
  assert.match(blocked, /default-src 'none'/);
  assert.match(blocked, /script-src 'nonce-abc123'/);
  assert.match(blocked, /img-src data: cid:;/);
  assert.match(contentSecurityPolicy("abc123", true), /img-src data: cid: https: http:;/);
});

test("links leave the message view instead of replacing it", () => {
  assert.equal(linkAction("about:blank"), "load");
  assert.equal(linkAction("about:blank#section"), "load");
  assert.equal(linkAction("https://example.com"), "browser");
  assert.equal(linkAction("mailto:a@example.com?subject=Hi"), "compose");
  assert.equal(linkAction("tel:+3170000000"), "browser");
  assert.equal(linkAction("data:text/html,<script>"), "block");
  assert.equal(linkAction("intent://scan/#Intent;end"), "block");
  assert.equal(linkAction("file:///etc/passwd"), "block");
});
