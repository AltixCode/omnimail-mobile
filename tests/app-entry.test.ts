import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Expo Router evaluates a route file only when it renders. A closed app that
// Android wakes for a notification button renders nothing, so the background
// task must be defined by the entry file itself.
test("the entry file defines the notification task before the router starts", async () => {
  const root = new URL("../", import.meta.url);
  const { main } = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
  assert.notEqual(main, "expo-router/entry");
  const entry = await readFile(new URL(main, root), "utf8");
  const task = entry.indexOf('import "./src/services/notifications"');
  const router = entry.indexOf('import "expo-router/entry"');
  assert.ok(task >= 0 && router > task, "task import comes first");
});
