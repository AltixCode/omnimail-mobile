import type { SwipeAction } from "./preferences.ts";

export interface SwipeSpec {
  action: Exclude<SwipeAction, "none">;
  label: string;
  tone: "primary" | "danger" | "warning" | "success";
  /** The row slides away; otherwise it springs back after acting. */
  removesRow: boolean;
}

/** What a configured swipe does to one message; null means that direction is off. */
export function swipeSpec(
  action: SwipeAction,
  message: { isRead: boolean; isStarred: boolean },
): SwipeSpec | null {
  switch (action) {
    case "archive":
      return { action, label: "Archive", tone: "primary", removesRow: true };
    case "trash":
      return { action, label: "Delete", tone: "danger", removesRow: true };
    case "spam":
      return { action, label: "Spam", tone: "warning", removesRow: true };
    case "read":
      return { action, label: message.isRead ? "Unread" : "Read", tone: "success", removesRow: false };
    case "star":
      return { action, label: message.isStarred ? "Unstar" : "Star", tone: "warning", removesRow: false };
    case "snooze":
      // The row stays until a time has actually been chosen.
      return { action, label: "Snooze", tone: "warning", removesRow: false };
    case "none":
      return null;
  }
}
