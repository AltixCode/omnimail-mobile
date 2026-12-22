import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAttachment } from "../src/services/attachments.ts";

const att = { id: "a1", filename: "../slip.pdf", contentType: "application/pdf" };

function deps(over = {}) {
  const calls: unknown[][] = [];
  return {
    calls,
    cacheDirectory: "file:///cache/",
    makeDirectory: async (dir: string) => void calls.push(["mkdir", dir]),
    download: async (uri: string) => (calls.push(["download", uri]), { status: 200, uri }),
    view: async (uri: string, mimeType: string) => void calls.push(["view", uri, mimeType]),
    share: async (uri: string, mimeType: string) => void calls.push(["share", uri, mimeType]),
    ...over,
  };
}

const local = "file:///cache/attachments/a1/slip.pdf";

test("open downloads into the attachment's own folder and previews it", async () => {
  const d = deps();
  await handleAttachment(att, "open", d);
  assert.deepEqual(d.calls, [
    ["mkdir", "file:///cache/attachments/a1/"],
    ["download", local],
    ["view", local, "application/pdf"],
  ]);
});

test("share goes to the share sheet, not the preview", async () => {
  const d = deps();
  await handleAttachment(att, "share", d);
  assert.deepEqual(d.calls.at(-1), ["share", local, "application/pdf"]);
});

test("a type the device cannot preview falls back to sharing", async () => {
  const d = deps({ view: async () => Promise.reject(new Error("no app")) });
  await handleAttachment(att, "open", d);
  assert.deepEqual(d.calls.at(-1), ["share", local, "application/pdf"]);
});

test("a failed download is reported and nothing is opened", async () => {
  const d = deps({ download: async (uri: string) => ({ status: 404, uri }) });
  await assert.rejects(handleAttachment(att, "open", d), /404/);
  assert.equal(d.calls.some(([c]) => c === "view" || c === "share"), false);
});
