import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { MAIL_VIEW_LIB, mailLayout } from "../src/services/mailView.ts";

const lib = new Function(`${MAIL_VIEW_LIB}; return { parseColor, contrast, darkBackground, readableText, fitScale };`)();

test("css colours are parsed, transparent ones ignored", () => {
  assert.deepEqual(lib.parseColor("rgb(255, 255, 255)"), [255, 255, 255, 1]);
  assert.deepEqual(lib.parseColor("rgba(0, 0, 0, 0.5)"), [0, 0, 0, 0.5]);
  assert.equal(lib.parseColor("rgba(0, 0, 0, 0)"), null);
  assert.equal(lib.parseColor("transparent"), null);
  assert.equal(lib.parseColor(""), null);
});

test("light backgrounds become dark, dark and saturated ones are kept", () => {
  for (const light of [[255, 255, 255], [248, 248, 248], [255, 250, 230]]) {
    const out = lib.darkBackground(light);
    assert.ok(lib.contrast(out, [255, 255, 255]) >= 10, `${light} -> ${out}`);
  }
  assert.equal(lib.darkBackground([17, 17, 17]), null);
  assert.equal(lib.darkBackground([0, 40, 120]), null);
  assert.equal(lib.darkBackground([245, 140, 30]), null);
});

test("unreadable text is moved until it meets WCAG AA, readable text is untouched", () => {
  const dark = [17, 24, 39];
  for (const color of [[0, 0, 0], [0, 40, 120], [90, 90, 90], [2, 110, 200]]) {
    const out = lib.readableText(color, dark);
    assert.ok(lib.contrast(out, dark) >= 4.5, `${color} -> ${out}`);
  }
  assert.ok(lib.contrast(lib.readableText([0, 0, 0], dark), dark) >= 12, "black body text must not turn dull grey");
  assert.equal(lib.readableText([255, 255, 255], dark), null);
  assert.ok(lib.contrast(lib.readableText([255, 255, 255], [250, 250, 250]), [250, 250, 250]) >= 4.5);
});

test("wide mail is scaled to fit, but never below a readable size", () => {
  assert.equal(lib.fitScale(390, 390), 1);
  assert.equal(lib.fitScale(390, 200), 1);
  assert.equal(lib.fitScale(390, 600), 0.65);
  assert.equal(lib.fitScale(390, 2000), 0.55);
  assert.equal(lib.fitScale(0, 0), 1);
});

test("the mail body takes the whole touch only for a pinch", () => {
  const source = readFileSync(new URL("../src/components/MailBody.tsx", import.meta.url), "utf8");
  // On Android a bare nestedScrollEnabled claims every drag, and the view is as tall as the mail, so nothing scrolls.
  assert.match(source, /nestedScrollEnabled=\{pinching\}/);
});

test("the view grows with zoomed mail, so the page can scroll all of it", () => {
  const report = (height: unknown, zoom: unknown, top: unknown) => mailLayout(JSON.stringify({ height, zoom, top }));
  assert.deepEqual(report(1200.2, 1, 0), { height: 1201, shift: 0 });
  assert.deepEqual(report(1000, 2, 150), { height: 2000, shift: 300 });
});

test("a broken layout report is ignored", () => {
  for (const data of ["", "abc", "null", "12", "{}", '{"height":0,"zoom":1,"top":0}', '{"height":-5,"zoom":1,"top":0}', '{"height":100,"zoom":0,"top":0}', '{"height":"x","zoom":1,"top":0}']) {
    assert.equal(mailLayout(data), null, data);
  }
});
