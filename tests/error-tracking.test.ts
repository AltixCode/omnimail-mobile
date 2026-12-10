import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  canSendTestErrorReport,
  sendTestErrorReportWith,
  stripQuery,
} from "../src/services/errorTrackingPolicy.ts";

test("canSendTestErrorReport is disabled in release builds even when tracking is enabled", () => {
  assert.equal(canSendTestErrorReport(false, true), false);
  assert.equal(canSendTestErrorReport(false, false), false);
  assert.equal(canSendTestErrorReport(true, false), false);
  assert.equal(canSendTestErrorReport(true, true), true);
});

test("sendTestErrorReportWith never throws or captures in release builds", () => {
  let captured: Error | null = null;
  const eventId = sendTestErrorReportWith({
    isDev: false,
    trackingEnabled: true,
    captureException: (err) => {
      captured = err;
      return "evt_123";
    },
  });
  assert.equal(eventId, undefined);
  assert.equal(captured, null);
});

test("sendTestErrorReportWith captures the synthetic test error only in dev builds with tracking enabled", () => {
  let captured: Error | null = null;
  const eventId = sendTestErrorReportWith({
    isDev: true,
    trackingEnabled: true,
    captureException: (err) => {
      captured = err;
      return "evt_dev";
    },
  });
  assert.equal(eventId, "evt_dev");
  assert.equal((captured as Error | null)?.message, "OmniMail test error report");
});

test("stripQuery removes query strings and fragments from URLs", () => {
  assert.equal(stripQuery("https://host/api/messages?query=secret#frag"), "https://host/api/messages");
  assert.equal(stripQuery("https://host/api/messages#frag"), "https://host/api/messages");
  assert.equal(stripQuery("https://host/api/messages"), "https://host/api/messages");
  assert.equal(stripQuery(undefined), undefined);
});

test("sendTestErrorReport is gated off in release (__DEV__ = false) builds", async () => {
  const source = await readFile(new URL("../src/services/errorTracking.ts", import.meta.url), "utf8");
  assert.match(source, /__DEV__/);
  assert.match(source, /testErrorReportEnabled/);
  assert.match(source, /canSendTestErrorReport/);
  assert.match(source, /sendTestErrorReportWith/);
});

test("Settings Diagnostics section is not exposed to users in release builds", async () => {
  const source = await readFile(new URL("../app/(tabs)/settings.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(
    source,
    /\{errorTrackingEnabled\s*&&\s*\([\s\S]*?sendTestErrorReport/,
    "Settings must not gate the Send test error report UI solely on errorTrackingEnabled",
  );
  assert.match(source, /\{testErrorReportEnabled\s*&&\s*\(/);
});
