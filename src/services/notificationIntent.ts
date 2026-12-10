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

/** Same rule as the server's push badge: unread inbox mail of accounts that notify. */
export function unreadInboxCount(
  accounts: ReadonlyArray<{
    id: string;
    folders?: ReadonlyArray<{ path: string; specialUse?: string | null; unreadCount: number }>;
  }>,
  mutedAccountIds: ReadonlyArray<string>,
): number {
  return accounts
    .filter((account) => !mutedAccountIds.includes(account.id))
    .flatMap((account) => account.folders ?? [])
    .filter((folder) => folder.specialUse === "\\Inbox" || folder.path === "INBOX")
    .reduce((total, folder) => total + folder.unreadCount, 0);
}

/**
 * The icon badge to set, or null to leave it alone. expo-notifications answers
 * a zero badge on Android by cancelling every delivered notification.
 */
export function badgeCountToApply(platform: string, unread: number): number | null {
  return platform === "android" && unread === 0 ? null : unread;
}
