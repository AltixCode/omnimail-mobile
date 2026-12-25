import test from "node:test";
import assert from "node:assert/strict";
import { printableHtml } from "../src/services/print.ts";

const mail = { subject: "A <b> & c", from: "Ann <ann@example.org>", to: "me@example.org", cc: "", date: "Dec 24", bodyHtml: null, bodyText: "1 < 2\nnext" };

test("a printed plain-text mail is escaped and keeps its lines", () => {
  const html = printableHtml(mail);
  assert.match(html, /<h1>A &lt;b&gt; &amp; c<\/h1>/);
  assert.match(html, /Ann &lt;ann@example\.org&gt;/);
  assert.match(html, /<pre>1 &lt; 2\nnext<\/pre>/);
  assert.doesNotMatch(html, /Cc:/);
});

test("printing HTML mail drops scripts and loads nothing remote unless allowed", () => {
  const bodyHtml = '<p onclick="x()">Hi</p><script>alert(1)</script><img src="https://t.example/p.gif">';
  const blocked = printableHtml({ ...mail, bodyHtml });
  assert.doesNotMatch(blocked, /<script|onclick/i);
  assert.match(blocked, /img-src data:/);
  assert.doesNotMatch(blocked, /img-src[^;]*https:/);
  assert.match(printableHtml({ ...mail, bodyHtml }, { remoteImages: true }), /img-src[^;]*https:/);
});
