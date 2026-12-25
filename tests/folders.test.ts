import test from "node:test";
import assert from "node:assert/strict";
import { ownFolders, folderTitle } from "../src/services/folders.ts";

const f = (path: string, extra: object = {}) => ({
  id: path, accountId: "a", name: path.split("/").pop()!, path, unreadCount: 0, totalCount: 0, ...extra,
});

test("own folders leave out everything that has its own view", () => {
  const folders = [
    f("INBOX", { role: "inbox" }),
    f("Papierkorb", { role: "trash" }),
    f("Projects", { role: null }),
    f("Projects/Robin", { role: null }),
    f("[Gmail]", { role: null }),
    f("[Gmail]/Important", { role: null, specialUse: "\\Important" }),
  ];
  assert.deepEqual(ownFolders(folders).map((x) => x.path), ["Projects", "Projects/Robin"]);
});

test("a server that does not send roles yet still hides the standard folders", () => {
  const folders = [f("INBOX"), f("Sent", { specialUse: "\\Sent" }), f("Junk", { specialUse: "\\Junk" }), f("Taxes")];
  assert.deepEqual(ownFolders(folders).map((x) => x.path), ["Taxes"]);
});

test("a nested folder is shown with its parents", () => {
  assert.equal(folderTitle(f("INBOX/Work/2026")), "Work / 2026");
  assert.equal(folderTitle(f("[Gmail]/Travel")), "Travel");
  assert.equal(folderTitle(f("INBOX.Work.Tax", { name: "Tax" })), "Work / Tax");
  assert.equal(folderTitle(f("v1.2", { name: "v1.2" })), "v1.2");
});
