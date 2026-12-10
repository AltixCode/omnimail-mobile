import { test } from "node:test";
import assert from "node:assert/strict";
import { draftContentKey } from "../src/services/draftKey.ts";

const base = { to: ["a@x.test"], cc: [], bcc: [], subject: "Re: hi", bodyHtml: "", attachments: [] };

test("an untouched prefilled reply has the same key, any edit changes it", () => {
  assert.equal(draftContentKey(base), draftContentKey({ ...base, subject: " Re: hi " }));
  for (const change of [
    { bodyHtml: "<div>x</div>" },
    { to: [] },
    { bcc: ["b@x.test"] },
    { attachments: [{ name: "a.pdf", size: 1 }] },
  ]) {
    assert.notEqual(draftContentKey(base), draftContentKey({ ...base, ...change }));
  }
});

test("an editor that only holds empty markup counts as empty", () => {
  assert.equal(draftContentKey(base), draftContentKey({ ...base, bodyHtml: "<br>" }));
  assert.equal(draftContentKey(base), draftContentKey({ ...base, bodyHtml: "<div><br></div>" }));
});
