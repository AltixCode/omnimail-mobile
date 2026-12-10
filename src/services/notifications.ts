import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import * as Device from "expo-device";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { api } from "./api";
import { getDeviceToken, setDeviceToken, getPushOptOut, getCachedPreferences } from "./storage";
import { parsePreferences } from "./preferences";
import { notificationIntent, unreadInboxCount, badgeCountToApply, NotificationIntent } from "./notificationIntent";

export const BACKGROUND_NOTIFICATION_TASK = "BACKGROUND-NOTIFICATION-TASK";

// Configure foreground notification handling
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

const handled = new Set<string>();

/** Runs a button action without opening the app, and says so if it fails. */
async function runQuickAction(intent: NotificationIntent): Promise<void> {
  const { type, messageId, notificationId, key } = intent;
  if (type === "open" || type === "reply" || handled.has(key)) return;
  handled.add(key);
  try {
    if (type === "mark_read") await api.messages.update(messageId, { isRead: true });
    else await api.messages.batch([messageId], type);
    await Notifications.dismissNotificationAsync(notificationId);
  } catch (error) {
    handled.delete(key);
    console.warn(`Notification action ${type} failed:`, error);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "That did not work",
        body: "Open OmniMail and try again.",
        data: { messageId },
      },
      trigger: null,
    });
  }
}

/**
 * Handles a tap or button press. Opening the app is left to the caller, which
 * knows whether the user is signed in and the navigator is ready.
 */
export function handleNotificationResponse(response: unknown, open: (path: string) => void): boolean {
  const intent = notificationIntent(response);
  if (!intent) return false;
  if (intent.type !== "open" && intent.type !== "reply") {
    void runQuickAction(intent);
    return true;
  }
  if (handled.has(intent.key)) return true;
  handled.add(intent.key);
  open(intent.type === "reply" ? `/message/${intent.messageId}?action=reply` : `/message/${intent.messageId}`);
  return true;
}

// Android delivers button presses to this task when the app is not running.
// It must be defined at module load, before any screen renders.
if (Platform.OS === "android") {
  TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data }) => {
    const intent = notificationIntent(data);
    if (intent) await runQuickAction(intent);
  });
}

/**
 * Buttons under a mail notification. Two sets, because the user picks whether
 * the middle one archives or deletes and the server names the set to use.
 */
export async function setupNotificationCategoriesAsync(): Promise<void> {
  if (Platform.OS === "web") return;
  const quiet = { opensAppToForeground: false, isAuthenticationRequired: true };
  const buttons = (identifier: string, buttonTitle: string, isDestructive = false) => [
    { identifier: "mark_read", buttonTitle: "Mark as read", options: quiet },
    { identifier, buttonTitle, options: { ...quiet, isDestructive } },
    { identifier: "reply", buttonTitle: "Reply", options: { opensAppToForeground: true } },
  ];
  try {
    await Notifications.setNotificationCategoryAsync("email_actions", buttons("archive", "Archive"));
    await Notifications.setNotificationCategoryAsync("email_actions_trash", buttons("trash", "Delete", true));
  } catch (err) {
    console.warn("Could not configure notification category:", err);
  }
}

/** Android sound is a property of the channel, so silent mail needs its own. */
async function setupNotificationChannelsAsync(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("default", {
    name: "New mail",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#3B82F6",
  });
  await Notifications.setNotificationChannelAsync("mail_silent", {
    name: "New mail (silent)",
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
    enableVibrate: false,
  });
}

/** Removes delivered notifications for mail the user has now seen. */
export async function dismissMessageNotificationsAsync(messageId: string): Promise<void> {
  try {
    for (const shown of await Notifications.getPresentedNotificationsAsync()) {
      if (shown.request.content.data?.messageId === messageId) {
        await Notifications.dismissNotificationAsync(shown.request.identifier);
      }
    }
  } catch (error) {
    console.warn("Could not clear notifications:", error);
  }
}

/** The server sets the icon badge on arrival; this lowers it after reading. */
export async function syncBadgeAsync(): Promise<void> {
  try {
    const [{ accounts }, cached] = await Promise.all([api.accounts.list(), getCachedPreferences()]);
    const preferences = parsePreferences(cached);
    const count = badgeCountToApply(Platform.OS, unreadInboxCount(accounts || [], preferences.mutedAccountIds));
    if (count !== null) await Notifications.setBadgeCountAsync(count);
  } catch (error) {
    console.warn("Could not update the badge:", error);
  }
}

/** Keeps this device registered unless the user turned notifications off here. */
export async function ensurePushRegistrationAsync(): Promise<void> {
  if (await getPushOptOut()) return;
  await registerForPushNotificationsAsync();
}

/** Shows a sample on this phone only, for when the server cannot reach it. */
export async function showLocalSampleNotification(): Promise<void> {
  await setupNotificationCategoriesAsync();
  await setupNotificationChannelsAsync();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "OmniMail",
      subtitle: "Test notification",
      body: "New mail will look like this: sender, subject and the first lines of the message.",
      sound: true,
      categoryIdentifier: "email_actions",
      data: { type: "test" },
    },
    trigger: null,
  });
}

export interface PushRegistrationResult {
  granted: boolean;
  token?: string;
  error?: string;
}

/**
 * Requests push notification permissions, obtains Expo push token,
 * and registers it with the OmniMail server.
 */
export async function registerForPushNotificationsAsync(): Promise<PushRegistrationResult> {
  // Android 13 only shows the permission prompt once a channel exists.
  await setupNotificationChannelsAsync();

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") {
    return {
      granted: false,
      error: "Push notification permissions not granted",
    };
  }

  if (!Device.isDevice) {
    return {
      granted: false,
      error: "Must use physical device for push notifications (simulators lack APNs/FCM tokens)",
    };
  }

  try {
    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId;

    const pushTokenData = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = pushTokenData.data;

    // Register with OmniMail backend
    await api.devices.register({
      token,
      platform: Platform.OS,
      deviceId: Device.modelId || undefined,
      deviceModel: `${Device.manufacturer || ""} ${Device.modelName || ""}`.trim() || undefined,
    });

    await setDeviceToken(token);

    return {
      granted: true,
      token,
    };
  } catch (error: any) {
    console.error("Failed to register push token with OmniMail server:", error);
    return {
      granted: false,
      error: error.message || "Failed to obtain or register push token",
    };
  }
}

/**
 * Unregisters the current device push token from OmniMail server
 */
export async function unregisterDevicePushTokenAsync(): Promise<void> {
  try {
    const token = await getDeviceToken();
    if (token) {
      await api.devices.unregister(token);
      await setDeviceToken(null);
    }
  } catch (error) {
    console.warn("Error unregistering device push token:", error);
  }
}

/** Asks Android to run the task above for button presses. */
export async function registerBackgroundNotificationTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK);
  } catch (error) {
    console.warn("Background notification task not registered:", error);
  }
}
