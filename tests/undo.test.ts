import test from "node:test";
import assert from "node:assert/strict";
import { undoSteps } from "../src/services/undo.ts";

const rows = [
  { id: "1", folderId: "inbox-a" },
  { id: "2", folderId: "inbox-b" },
  { id: "3", folderId: "inbox-a" },
];

test("moved mail goes back to the folder each message came from", () => {
  assert.deepEqual(undoSteps("archive", rows), [
    { messageIds: ["1", "3"], action: "move", folderId: "inbox-a" },
    { messageIds: ["2"], action: "move", folderId: "inbox-b" },
  ]);
});

test("snoozed mail is unsnoozed", () => {
  assert.deepEqual(undoSteps("snooze", rows), [{ messageIds: ["1", "2", "3"], action: "unsnooze" }]);
});

test("what cannot be taken back offers no undo", () => {
  assert.deepEqual(undoSteps("trash", rows, { forever: true }), []);
  assert.deepEqual(undoSteps("unsnooze", rows), []);
  assert.deepEqual(undoSteps("archive", []), []);
  assert.deepEqual(undoSteps("archive", [{ id: "1", folderId: "" }]), []);
});
