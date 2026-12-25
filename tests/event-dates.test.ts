import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { allDayRange, eventEnd, eventStart, eventTimesPayload, groupAgenda, meetingLink } from "../src/services/eventDates.ts";

const zone = process.env.TZ;
before(() => void (process.env.TZ = "America/New_York"));
after(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const allDay = (id: string, from: string, to: string) => ({
  id,
  isAllDay: true,
  startDate: `${from}T00:00:00.000Z`,
  endDate: `${to}T00:00:00.000Z`,
});

test("an all-day event stays on its own day west of UTC", () => {
  const event = allDay("a", "2026-12-25", "2026-12-26");
  assert.equal(eventStart(event).toDateString(), "Fri Dec 25 2026");
  assert.equal(eventEnd(event).toDateString(), "Fri Dec 25 2026");
});

test("an event without a real end still lasts through its start", () => {
  const event = allDay("a", "2026-12-25", "2026-12-25");
  assert.equal(eventEnd(event).toDateString(), "Fri Dec 25 2026");
  const point = { isAllDay: false, startDate: "2026-12-25T15:00:00Z", endDate: "2026-12-25T15:00:00Z" };
  assert.equal(eventEnd(point).toISOString(), "2026-12-25T15:00:00.000Z");
});

test("the agenda starts today and shows a long event on each of its days", () => {
  const now = new Date(2026, 11, 24, 12);
  const groups = groupAgenda(
    [
      { id: "later", isAllDay: false, startDate: "2026-12-25T20:00:00Z", endDate: "2026-12-25T21:00:00Z" },
      allDay("trip", "2026-12-23", "2026-12-26"),
      allDay("past", "2026-12-20", "2026-12-21"),
    ],
    now,
  );
  assert.deepEqual(
    groups.map((g) => [g.dateKey, g.events.map((e) => e.id)]),
    [
      ["2026-12-24", ["trip"]],
      ["2026-12-25", ["trip", "later"]],
    ],
  );
});

test("an endless event is not repeated for ever, and a broken date is skipped", () => {
  const now = new Date(2026, 11, 24, 12);
  const groups = groupAgenda(
    [allDay("long", "2026-12-24", "2036-12-24"), { id: "bad", isAllDay: false, startDate: "?", endDate: "?" }],
    now,
  );
  assert.equal(groups.length, 31);
  assert.ok(groups.every((g) => g.events.every((e) => e.id === "long")));
});

test("timed events are sent as instants, all-day events as plain dates", () => {
  const start = new Date(2026, 11, 25, 22, 30);
  const end = new Date(2026, 11, 26, 9, 0);
  assert.deepEqual(eventTimesPayload(start, end, true), { startDate: "2026-12-25", endDate: "2026-12-26", isAllDay: true });
  assert.deepEqual(eventTimesPayload(start, end, false), {
    startDate: "2026-12-26T03:30:00.000Z",
    endDate: "2026-12-26T14:00:00.000Z",
    isAllDay: false,
  });
});

test("an all-day range names one day once and several days from first to last", () => {
  assert.equal(allDayRange(allDay("a", "2026-12-25", "2026-12-26")), "All day");
  assert.equal(allDayRange(allDay("a", "2026-12-25", "2026-12-28")), "All day, Dec 25 to Dec 27");
});

test("the video call of an event is found in its place or notes, nothing else is", () => {
  const link = (text: string) => meetingLink({ location: null, description: text });
  assert.equal(link("Join: https://meet.google.com/abc-defg-hij."), "https://meet.google.com/abc-defg-hij");
  assert.equal(link("https://us02web.zoom.us/j/123?pwd=a_b"), "https://us02web.zoom.us/j/123?pwd=a_b");
  assert.equal(link("<https://teams.microsoft.com/l/meetup-join/19%3ameeting/0?context=x>"), "https://teams.microsoft.com/l/meetup-join/19%3ameeting/0?context=x");
  assert.equal(link("https://zoom.us.evil.example/j/1 https://example.com"), null);
  assert.equal(meetingLink({ location: "https://meet.google.com/abc-defg-hij", description: null }), "https://meet.google.com/abc-defg-hij");
});
