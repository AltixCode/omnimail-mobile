// What the user asked for by touching a mail notification. No React Native
// imports, so it can be tested with plain node.

export const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";

const ACTIONS = ["reply", "mark_read", "archive", "trash"] as const;

export interface NotificationIntent {
  type: "open" | (typeof ACTIONS)[number];
  messageId: string;
  notificationId: string;
  /** The same touch can arrive from several places; handle each key once. */
  key: string;
}

export function notificationIntent(response: unknown): NotificationIntent | null {
  const { actionIdentifier, notification } = (response ?? {}) as {
    actionIdentifier?: string;
    notification?: { request?: { identifier?: string; content?: { data?: unknown; dataString?: string } } };
  };
  const request = notification?.request;
  if (!actionIdentifier || !request) return null;

  let data = request.content?.data as { messageId?: unknown } | undefined;
  if (!data?.messageId && request.content?.dataString) {
    try {
      data = JSON.parse(request.content.dataString);
    } catch {
      return null;
    }
  }
  const messageId = data?.messageId;
  if (typeof messageId !== "string" || !messageId) return null;

  const type = actionIdentifier === DEFAULT_ACTION ? "open" : ACTIONS.find((a) => a === actionIdentifier);
  if (!type) return null;

  const notificationId = request.identifier ?? "";
  return { type, messageId, notificationId, key: `${notificationId}:${actionIdentifier}` };
}
