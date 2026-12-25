import { addDays, format, startOfDay } from "date-fns";

/**
 * When an event happens, for the person looking at it (mirrors the web app's
 * event-dates.ts). All-day events are stored as UTC midnights with an exclusive
 * end, so reading them as plain times puts them on the wrong day outside UTC.
 */
export interface EventTimes {
  startDate: string;
  endDate: string;
  isAllDay: boolean;
}

/** An event is listed on at most this many days. */
const MAX_DAYS = 31;

const localMidnight = (utc: Date) => new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());

export function eventStart(event: EventTimes): Date {
  const start = new Date(event.startDate);
  return event.isAllDay ? localMidnight(start) : start;
}

/** The last moment that belongs to the event. */
export function eventEnd(event: EventTimes): Date {
  const start = eventStart(event);
  const end = new Date(event.endDate);
  if (!event.isAllDay) return end > start ? new Date(end.getTime() - 1) : start;
  const last = localMidnight(end);
  return new Date((last > start ? last : addDays(start, 1)).getTime() - 1);
}

export interface AgendaDay<T> {
  dateKey: string;
  date: Date;
  events: T[];
}

/** Events by day from today on; one that lasts several days is on each of them. */
export function groupAgenda<T extends EventTimes>(events: readonly T[], now: Date = new Date()): AgendaDay<T>[] {
  const today = startOfDay(now);
  const days = new Map<string, AgendaDay<T>>();
  const sorted = events
    .map((event) => ({ event, start: eventStart(event), end: eventEnd(event) }))
    .filter(({ start, end }) => !Number.isNaN(start.getTime()) && end >= today)
    .sort((a, b) => Number(b.event.isAllDay) - Number(a.event.isAllDay) || a.start.getTime() - b.start.getTime());
  for (const { event, start, end } of sorted) {
    let day = start > today ? startOfDay(start) : today;
    for (let i = 0; i < MAX_DAYS && day <= end; i++, day = addDays(day, 1)) {
      const dateKey = format(day, "yyyy-MM-dd");
      const group = days.get(dateKey);
      if (group) group.events.push(event);
      else days.set(dateKey, { dateKey, date: day, events: [event] });
    }
  }
  return [...days.values()].sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** The dates of an event as the server takes them: all-day ones as first and last day. */
export function eventTimesPayload(start: Date, end: Date, isAllDay: boolean) {
  return isAllDay
    ? { startDate: format(start, "yyyy-MM-dd"), endDate: format(end, "yyyy-MM-dd"), isAllDay }
    : { startDate: start.toISOString(), endDate: end.toISOString(), isAllDay };
}

export function allDayRange(event: EventTimes): string {
  const first = format(eventStart(event), "MMM d");
  const last = format(eventEnd(event), "MMM d");
  return first === last ? "All day" : `All day, ${first} to ${last}`;
}

const MEETING_LINKS = [
  /https:\/\/meet\.google\.com\/[a-z0-9-]+/i,
  /https:\/\/(?:[a-z0-9-]+\.)?zoom\.us\/[a-z0-9/?=_&.%-]*[a-z0-9/=_-]/i,
  /https:\/\/teams\.microsoft\.com\/[^\s"'<>]+/i,
  /https:\/\/[a-z0-9-]+\.webex\.com\/[^\s"'<>]+/i,
];

/** The video call of an event: the first known meeting link in its place or notes. */
export function meetingLink({ location, description }: { location?: string | null; description?: string | null }): string | null {
  const text = `${location ?? ""} ${description ?? ""}`;
  for (const pattern of MEETING_LINKS) {
    const link = text.match(pattern)?.[0];
    if (link) return link;
  }
  return null;
}
