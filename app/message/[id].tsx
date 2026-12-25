import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Share,
  Platform,
  Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { WebView } from "react-native-webview";
import { format, parseISO } from "date-fns";
import * as Print from "expo-print";
import type { AttachmentAction } from "../../src/services/attachments";
import { openServerFile } from "../../src/services/serverFile";
import { mailViewScript } from "../../src/services/mailView";
import {
  ArrowLeft,
  Star,
  Mail,
  Archive,
  Trash2,
  Reply,
  ReplyAll,
  Forward,
  Paperclip,
  Share2,
  Calendar,
  MoreVertical,
  Check,
  FileText,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Inbox,
  FolderInput,
  Clock,
  Send,
  Languages,
  AlarmClock,
} from "lucide-react-native";
import { MoveFolderModal } from "../../src/components/MoveFolderModal";
import { ActionSheet, Sheet, snoozeSheet } from "../../src/components/ActionSheet";
import { usePreferences } from "../../src/context/PreferencesContext";
import { contentSecurityPolicy, linkAction, stripActiveContent } from "../../src/services/emailHtml";
import { useTheme } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { dismissMessageNotificationsAsync } from "../../src/services/notifications";
import { api } from "../../src/services/api";
import { errorMessage, runAction, toast } from "../../src/services/feedback";
import { getServerUrl } from "../../src/services/storage";
import { printableHtml } from "../../src/services/print";
import { undoFiling } from "../../src/services/filing";
import type { FilingAction } from "../../src/services/undo";
import { resolveReplyRecipients } from "../../src/services/reply";
import { translateEmailMessage } from "../../src/services/translate";
import { MessageDetail, MailAccount, TranslationResult } from "../../src/types";
import { Spacing, Typography } from "../../src/constants/theme";

export default function MessageDetailScreen() {
  const { id, action } = useLocalSearchParams<{ id: string; action?: string }>();
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const { user } = useAuth();
  const { preferences } = usePreferences();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // Lets our own height script run while the mail's scripts cannot.
  const scriptNonce = useMemo(() => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2), [id]);

  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [message, setMessage] = useState<MessageDetail | null>(null);
  const [thread, setThread] = useState<MessageDetail[]>([]);
  const [webViewHeight, setWebViewHeight] = useState(300);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [moveModalVisible, setMoveModalVisible] = useState(false);

  // Remote image privacy: blocked by default, same policy as the web app.
  const [trustedSenders, setTrustedSenders] = useState<Set<string>>(new Set());
  const [loadRemoteImages, setLoadRemoteImages] = useState(false);
  const [trustingSender, setTrustingSender] = useState(false);

  // Translation state
  const [isTranslating, setIsTranslating] = useState(false);
  const [translatedData, setTranslatedData] = useState<TranslationResult | null>(null);
  const [showTranslated, setShowTranslated] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);

  const handleTranslate = async () => {
    if (!message) return;
    if (translatedData) {
      setShowTranslated((prev) => !prev);
      return;
    }
    setIsTranslating(true);
    setTranslationError(null);
    try {
      const result = await translateEmailMessage({
        id: message.id,
        subject: message.subject,
        bodyHtml: message.bodyHtml,
        bodyText: message.bodyText,
      });
      setTranslatedData(result);
      setShowTranslated(true);
    } catch (err: any) {
      console.error("Translation error:", err);
      const msg = err.message || "Failed to translate email";
      setTranslationError(msg);
      Alert.alert("Translation Failed", msg);
    } finally {
      setIsTranslating(false);
    }
  };

  useEffect(() => {
    api.settings.trustedSenders
      .list()
      .then((res) => {
        setTrustedSenders(
          new Set((res.senders || []).map((s) => s.email.toLowerCase())),
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    api.accounts
      .list()
      .then((res) => {
        setAccounts(res.accounts || []);
      })
      .catch(() => {});
  }, []);

  const cleanSenderEmail =
    (message?.fromAddress || "")
      .trim()
      .toLowerCase()
      .match(/<([^>]+)>/)?.[1]
      ?.trim() || (message?.fromAddress || "").trim().toLowerCase();

  const isDraft = Boolean(
    message?.folder?.specialUse === "\\Drafts" ||
    message?.folder?.name?.toLowerCase().includes("draft") ||
    (message?.flags && message.flags.includes("\\Draft"))
  );

  const isSenderTrusted = (() => {
    if (!cleanSenderEmail || trustedSenders.size === 0) return false;
    if (trustedSenders.has(cleanSenderEmail)) return true;
    const atIndex = cleanSenderEmail.indexOf("@");
    if (atIndex !== -1) {
      const domain = cleanSenderEmail.slice(atIndex);
      if (trustedSenders.has(domain)) return true;
    }
    return false;
  })();

  useEffect(() => {
    setLoadRemoteImages(isSenderTrusted || preferences.remoteImages === "always");
  }, [isSenderTrusted, preferences.remoteImages, message?.id]);

  const handleAlwaysTrustSender = async () => {
    if (!cleanSenderEmail || trustingSender) return;
    setTrustingSender(true);
    try {
      await api.settings.trustedSenders.add(cleanSenderEmail);
      setTrustedSenders((prev) => new Set(prev).add(cleanSenderEmail));
      setLoadRemoteImages(true);
    } catch (err) {
      console.warn("Failed to add trusted sender:", err);
    } finally {
      setTrustingSender(false);
    }
  };

  useEffect(() => {
    if (id) {
      loadMessage(id);
    }
  }, [id]);

  const loadMessage = async (msgId: string) => {
    try {
      setLoading(true);
      setError(null);
      setWebViewHeight(300);
      setLoadRemoteImages(false);
      const res = await api.messages.get(msgId);
      void dismissMessageNotificationsAsync(msgId);
      setMessage(res.message);
      setThread(res.thread || [res.message]);

      if (!res.message.isRead && preferences.markReadOnOpen) {
        api.messages
          .update(msgId, { isRead: true })
          .then(() => setMessage((m) => (m?.id === msgId ? { ...m, isRead: true } : m)))
          .catch(() => {});
      }
    } catch (err: any) {
      console.error("Failed to load message detail:", err);
      setError(err.message || "Failed to load email");
    } finally {
      setLoading(false);
    }
  };

  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<
    string | null
  >(null);

  const handleOpenAttachment = async (
    att: { id: string; filename: string; contentType: string },
    action: AttachmentAction = "open",
  ) => {
    try {
      setDownloadingAttachmentId(att.id);
      if (Platform.OS === "web") {
        window.open(`${await getServerUrl()}/api/attachments/${att.id}`, "_blank");
        return;
      }

      await openServerFile(`/api/attachments/${att.id}`, att, action);
    } catch (err: any) {
      console.error("Failed to open attachment:", err);
      Alert.alert(
        "Attachment Error",
        err.message || "Failed to download attachment.",
      );
    } finally {
      setDownloadingAttachmentId(null);
    }
  };

  /**
   * Runs a server action with toast feedback (auto-retry, Retry button) and
   * leaves the screen when it worked, now or after a later Retry.
   */
  const doAndGoBack = async <T,>(
    label: string,
    success: string,
    run: () => Promise<T>,
    filing?: FilingAction,
  ) => {
    if (!message) return;
    try {
      setActionLoading(true);
      const ok = await runAction({
        label,
        success,
        successAction: filing ? undoFiling(filing, [message], { forever: filing === "trash" && inTrash }) : null,
        accountId: message.accountId,
        run,
        onRetrySuccess: () => router.back(),
      });
      if (ok !== undefined) router.back();
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleStar = async () => {
    if (!message) return;
    const newStarred = !message.isStarred;
    setMessage((m) => (m ? { ...m, isStarred: newStarred } : m));
    await runAction({
      label: newStarred ? "Star" : "Unstar",
      success: newStarred ? "Starred" : "Star removed",
      accountId: message.accountId,
      run: () => api.messages.update(message.id, { isStarred: newStarred }),
      onFinalFailure: () => setMessage((m) => (m ? { ...m, isStarred: !newStarred } : m)),
      onRetrySuccess: () => setMessage((m) => (m ? { ...m, isStarred: newStarred } : m)),
    });
  };

  const handleToggleRead = async () => {
    if (!message) return;
    const newRead = !message.isRead;
    setMessage((m) => (m ? { ...m, isRead: newRead } : m));
    await runAction({
      label: newRead ? "Mark read" : "Mark unread",
      success: newRead ? "Marked read" : "Marked unread",
      accountId: message.accountId,
      run: () => api.messages.update(message.id, { isRead: newRead }),
      onFinalFailure: () => setMessage((m) => (m ? { ...m, isRead: !newRead } : m)),
      onRetrySuccess: () => setMessage((m) => (m ? { ...m, isRead: newRead } : m)),
    });
  };

  const isSpam = Boolean(
    message?.folder?.specialUse === "\\Junk" ||
      message?.folder?.name?.toLowerCase().includes("spam") ||
      message?.folder?.name?.toLowerCase().includes("junk"),
  );

  const handleToggleSpam = async () => {
    if (!message) return;
    const action = isSpam ? "inbox" : "spam";
    const label = isSpam ? "Move to Inbox" : "Report spam";
    await doAndGoBack(
      label,
      isSpam ? "Moved to Inbox" : "Reported as spam",
      () => api.messages.batch([message.id], action),
      action,
    );
  };

  const handleArchive = async () => {
    if (!message) return;
    await doAndGoBack("Archive", "Archived", () => api.messages.batch([message.id], "archive"), "archive");
  };

  const handleMoveToFolder = async (
    action: "inbox" | "archive" | "spam" | "trash" | "move",
    folderId?: string,
  ) => {
    if (!message) return;
    await doAndGoBack("Move", "Moved", () => api.messages.batch([message.id], action, folderId), action);
  };

  const inTrash = Boolean(
    message?.folder?.specialUse === "\\Trash" || message?.folder?.name?.toLowerCase().includes("trash"),
  );

  const handleDelete = async () => {
    if (!message) return;
    const run = () =>
      doAndGoBack(
        "Delete",
        inTrash ? "Deleted forever" : "Moved to Trash",
        () => api.messages.batch([message.id], "trash"),
        "trash",
      );
    if (!inTrash && !preferences.confirmDelete) {
      await run();
      return;
    }
    Alert.alert(
      inTrash ? "Delete forever?" : "Move to Trash?",
      inTrash ? "This cannot be undone." : undefined,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: run },
      ],
    );
  };

  const snoozedUntil =
    message?.snoozedUntil && new Date(message.snoozedUntil).getTime() > Date.now()
      ? message.snoozedUntil
      : null;

  const offerSnooze = () => {
    if (!message) return;
    setSheet(
      snoozeSheet((until) =>
        doAndGoBack(
          "Snooze",
          "Snoozed",
          () => api.messages.batch([message.id], "snooze", undefined, until.toISOString()),
          "snooze",
        ),
      ),
    );
  };

  const composeTo = (mailto: string) => {
    const [address = "", query = ""] = mailto.slice("mailto:".length).split("?");
    const fields = new URLSearchParams(query);
    let to = address;
    try {
      to = decodeURIComponent(address);
    } catch {}
    router.push({
      pathname: "/compose",
      params: {
        accountId: message?.accountId,
        to,
        subject: fields.get("subject") ?? undefined,
        bodyText: fields.get("body") ?? undefined,
      },
    });
  };

  const handleUnsubscribe = () => {
    const target = message?.unsubscribe;
    if (!target) return;
    Alert.alert(
      "Unsubscribe?",
      target.url
        ? "This opens the sender's unsubscribe page."
        : "This starts an email to the sender asking to unsubscribe.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Continue",
          onPress: () => {
            if (target.url) Linking.openURL(target.url).catch(() => {});
            else if (target.mailto) composeTo(target.mailto);
          },
        },
      ],
    );
  };

  const handleBlockSender = () => {
    if (!message) return;
    const sender = cleanSenderEmail;
    Alert.alert(`Block ${sender}?`, "Their new mail goes straight to Spam, without a notification.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: () => {
          const unblock = () =>
            void runAction({ label: "Unblock", success: `${sender} unblocked`, run: () => api.blockedSenders.remove(sender) });
          void runAction({
            label: "Block sender",
            success: `${sender} is blocked`,
            successAction: { label: "Undo", onPress: unblock },
            accountId: message.accountId,
            run: () => api.blockedSenders.add(sender),
          });
        },
      },
    ]);
  };

  const handlePrint = async () => {
    if (!message) return;
    const html = printableHtml(
      {
        subject: message.subject || "",
        from: message.fromName ? `${message.fromName} <${message.fromAddress}>` : message.fromAddress,
        to: parseAddressesList(message.toAddresses).join(", "),
        cc: parseAddressesList(message.ccAddresses).join(", "),
        date: formatDate(message.date),
        bodyHtml: message.bodyHtml ?? null,
        bodyText: message.bodyText ?? null,
      },
      { remoteImages: loadRemoteImages },
    );
    try {
      await Print.printAsync({ html });
    } catch (err) {
      // iOS reports a closed print window as an error too.
      if (/did not complete/i.test(errorMessage(err))) return;
      toast.error("Printing failed", { description: errorMessage(err) });
    }
  };

  const openMore = () => {
    if (!message) return;
    setSheet({
      title: message.subject || "(No Subject)",
      items: [
        { label: message.isRead ? "Mark as unread" : "Mark as read", onPress: handleToggleRead },
        snoozedUntil
          ? {
              label: "Unsnooze",
              onPress: () =>
                doAndGoBack("Unsnooze", "Back in the inbox", () =>
                  api.messages.batch([message.id], "unsnooze"),
                ),
            }
          : { label: "Snooze…", keepOpen: true, onPress: offerSnooze },
        { label: "Move to folder…", onPress: () => setMoveModalVisible(true) },
        { label: isSpam ? "Not spam" : "Report spam", onPress: handleToggleSpam },
        { label: showTranslated ? "Show original" : "Translate to English", onPress: handleTranslate },
        ...(message.unsubscribe ? [{ label: "Unsubscribe", onPress: handleUnsubscribe }] : []),
        { label: "Block sender", onPress: handleBlockSender },
        {
          label: "New rule for this sender",
          onPress: () => router.push({ pathname: "/filters" as any, params: { sender: cleanSenderEmail } }),
        },
        { label: "Print", onPress: () => void handlePrint() },
        {
          label: "Show message source",
          onPress: () =>
            router.push({ pathname: "/source" as any, params: { id: message.id, subject: message.subject ?? "" } }),
        },
      ],
    });
  };

  const handleReply = () => {
    if (!message) return;
    const userEmails = [
      user?.email,
      message.account?.emailAddress,
      ...accounts.map((a) => a.emailAddress),
    ].filter(Boolean) as string[];

    const resolved = resolveReplyRecipients({
      targetMessage: message,
      threadMessages: thread,
      userEmails,
    });

    router.push({
      pathname: "/compose",
      params: {
        accountId: message.accountId,
        to: resolved.toAddress,
        subject: message.subject?.toLowerCase().startsWith("re:")
          ? message.subject
          : `Re: ${message.subject || ""}`,
        threadId: message.threadId || message.messageId || undefined,
        inReplyTo: message.messageId || undefined,
        replyToMessageId: message.id,
      },
    });
  };

  const handleReplyAll = () => {
    if (!message) return;
    const userEmails = [
      user?.email,
      message.account?.emailAddress,
      ...accounts.map((a) => a.emailAddress),
    ].filter(Boolean) as string[];

    const resolved = resolveReplyRecipients({
      targetMessage: message,
      threadMessages: thread,
      userEmails,
    });

    router.push({
      pathname: "/compose",
      params: {
        accountId: message.accountId,
        to: resolved.replyAllTo.join(", "),
        cc:
          resolved.replyAllCc.length > 0
            ? resolved.replyAllCc.join(", ")
            : undefined,
        subject: message.subject?.toLowerCase().startsWith("re:")
          ? message.subject
          : `Re: ${message.subject || ""}`,
        threadId: message.threadId || message.messageId || undefined,
        inReplyTo: message.messageId || undefined,
        replyToMessageId: message.id,
      },
    });
  };

  const handleForward = () => {
    if (!message) return;
    router.push({
      pathname: "/compose",
      params: {
        accountId: message.accountId,
        subject: message.subject?.toLowerCase().startsWith("fwd:")
          ? message.subject
          : `Fwd: ${message.subject || ""}`,
        // The composer loads the original itself, with its attachments.
        forwardFromId: message.id,
      },
    });
  };

  const handleSendNow = async () => {
    if (!message) return;
    const cleanId = message.id.replace(/^sched_/, "");
    await doAndGoBack("Send now", "Message sent", () => api.messages.scheduled.sendNow(cleanId));
  };

  const handleDeleteScheduled = async () => {
    if (!message) return;
    Alert.alert(
      "Cancel Scheduled Email",
      "Are you sure you want to cancel and delete this scheduled email?",
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Cancel Send",
          style: "destructive",
          onPress: async () => {
            try {
              setActionLoading(true);
              const cleanId = message.id.replace(/^sched_/, "");
              await api.messages.scheduled.delete(cleanId);
              router.back();
            } catch (err: any) {
              Alert.alert("Error", err.message || "Failed to cancel scheduled email.");
            } finally {
              setActionLoading(false);
            }
          },
        },
      ]
    );
  };

  const formatDate = (dateStr: string) => {
    try {
      return format(parseISO(dateStr), "EEEE, MMM d, yyyy 'at' h:mm a");
    } catch {
      return dateStr;
    }
  };

  // Blocks remote image loads (http/https and protocol-relative) in an
  // HTML string before it ever reaches the WebView -- has to happen at
  // the string level, before load, since blocking after the WebView has
  // already parsed the markup is too late to stop the request itself
  // (the whole point of blocking a tracking pixel). Mirrors the web
  // app's DOMPurify hook, but covers the attribute/CSS shapes real email
  // HTML actually uses beyond a plain <img src="...">.
  const BLOCKED_IMG_PLACEHOLDER =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='28' viewBox='0 0 120 28'%3E%3Crect width='120' height='28' fill='%23f1f5f9' rx='4'/%3E%3Ctext x='60' y='18' font-size='10' font-family='sans-serif' fill='%2394a3b8' text-anchor='middle'%3EImage blocked%3C/text%3E%3C/svg%3E";
  const REMOTE_URL = "(?:https?:)?\\/\\/[^\"'()\\s]+";

  const blockRemoteImages = (html: string): string => {
    let out = html;

    // <img src="..."> / src='...'
    out = out.replace(
      /<img\b([^>]*?)\ssrc=(["'])((?:https?:)?\/\/[^"']+)\2([^>]*)>/gi,
      (_m, pre: string, _q: string, src: string, post: string) =>
        `<img${pre}${post} data-omnimail-src="${src}" src="${BLOCKED_IMG_PLACEHOLDER}" style="border:1px dashed #cbd5e1;border-radius:4px;">`,
    );

    // srcset="..." on <img>/<source> -- responsive image candidates,
    // strip entirely rather than trying to preserve them for restore.
    out = out.replace(/\ssrcset=(["'])[^"']*\1/gi, "");

    // background="..." attribute (legacy, still common in email HTML
    // on <table>/<td>/<body>).
    out = out.replace(
      new RegExp(`\\sbackground=(["'])${REMOTE_URL}\\1`, "gi"),
      "",
    );

    // CSS background-image: url(...) inside any style="..." attribute
    // or <style> block.
    out = out.replace(
      new RegExp(
        `background(-image)?\\s*:\\s*url\\(\\s*['"]?${REMOTE_URL}['"]?\\s*\\)`,
        "gi",
      ),
      "background$1: none",
    );

    return out;
  };

  function cleanRedundantListMarkers(html: string): string {
    if (!html) return "";
    let cleaned = html.replace(
      /(<ul\b[^>]*>[\s\S]*?<\/ul>)/gi,
      (ulBlock) => {
        return ulBlock.replace(
          /(<li\b[^>]*>(?:\s*<(?:p|span|div)\b[^>]*>)*)([\s\u00a0]*(?:[-*+•·–—]|\d+[\.\)])[\s\u00a0]*)+/gi,
          (match, prefix) => prefix
        );
      }
    );
    cleaned = cleaned.replace(
      /(<ol\b[^>]*>[\s\S]*?<\/ol>)/gi,
      (olBlock) => {
        return olBlock.replace(
          /(<li\b[^>]*>(?:\s*<(?:p|span|div)\b[^>]*>)*)([\s\u00a0]*(?:\d+[\.\)]|[-*+•·–—])[\s\u00a0]*)+/gi,
          (match, prefix) => prefix
        );
      }
    );
    return cleaned;
  }

  function parseAddressesList(raw: string | null | undefined): string[] {
    if (!raw || typeof raw !== "string") return [];
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => {
            if (typeof item === "string") return item.trim();
            if (item && typeof item === "object") {
              if (item.name && item.address) return `${item.name} <${item.address}>`;
              return item.address || item.name || "";
            }
            return "";
          })
          .filter(Boolean);
      }
    } catch {}
    return trimmed
      .split(/[,;]/)
      .map((s) => s.trim().replace(/^<|>$/g, ""))
      .filter(Boolean);
  }

  // Build clean HTML document for WebView
  const getRenderHtml = () => {
    const rawContent =
      showTranslated && translatedData
        ? translatedData.bodyHtml ||
          (translatedData.bodyText
            ? `<p style="white-space: pre-wrap;">${translatedData.bodyText}</p>`
            : null)
        : message?.bodyHtml;
    if (!rawContent) return null;
    const textColor = isDark ? "#E2E8F0" : "#1E293B";
    const linkColor = isDark ? "#60A5FA" : "#2563EB";
    const bgColor = isDark ? "#111827" : "#FFFFFF";
    const rawClean = stripActiveContent(cleanRedundantListMarkers(rawContent));
    const bodyHtml = loadRemoteImages
      ? rawClean
      : blockRemoteImages(rawClean);

    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(scriptNonce, loadRemoteImages)}">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              font-size: 15px;
              line-height: 1.55;
              color: ${textColor};
              background-color: ${bgColor};
              margin: 0;
              padding: 16px;
              word-wrap: break-word;
              overflow-wrap: break-word;
            }
            a { color: ${linkColor}; text-decoration: underline; }
            img { max-width: 100% !important; height: auto !important; border-radius: 6px; }
            table { max-width: 100% !important; }
            ul { list-style-type: disc !important; padding-left: 20px !important; margin: 0.5em 0 !important; }
            ol { list-style-type: decimal !important; padding-left: 20px !important; margin: 0.5em 0 !important; }
            li { margin: 0.25em 0 !important; }
            li > p { margin: 0 0 0.25em 0 !important; }
            pre, code { white-space: pre-wrap; font-size: 13px; }
            blockquote { border-left: 3px solid ${isDark ? "#374151" : "#E2E8F0"}; margin-left: 0; padding-left: 12px; color: ${isDark ? "#9CA3AF" : "#5B6A81"}; }
          </style>
        </head>
        <body>
          ${bodyHtml}
          <script nonce="${scriptNonce}">${mailViewScript(isDark)}
          </script>
        </body>
      </html>
    `;
  };

  // "Reply" on a notification lands here; start the reply once the mail is loaded.
  const repliedFromNotification = useRef(false);
  useEffect(() => {
    if (action !== "reply" || message?.id !== id || repliedFromNotification.current) return;
    repliedFromNotification.current = true;
    handleReply();
  }, [action, id, message]);

  if (loading) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={styles.topNav}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            style={styles.navButton}
          >
            <ArrowLeft size={22} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textMuted }]}>
            Loading email...
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !message) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={styles.topNav}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            style={styles.navButton}
          >
            <ArrowLeft size={22} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={styles.loadingContainer}>
          <Text style={[styles.errorText, { color: colors.danger }]}>
            {error || "Message not found"}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => loadMessage(id!)}
            style={[
              styles.retryBtn,
              { backgroundColor: colors.surfaceHighlight },
            ]}
          >
            <Text style={{ color: colors.primary, fontWeight: "600" }}>
              Retry
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={["top", "left", "right", "bottom"]}
    >
      {/* Top Nav & Quick Actions */}
      <View style={[styles.topNav, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
          style={styles.navButton}
        >
          <ArrowLeft size={22} color={colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.navActions}>
          {isTranslating && <ActivityIndicator size="small" color={colors.primary} />}
          {!message.isScheduled && (
            <>
              <TouchableOpacity
                onPress={handleToggleStar}
                style={styles.navActionButton}
                accessibilityRole="button"
                accessibilityLabel={message.isStarred ? "Remove star" : "Star"}
              >
                <Star
                  size={22}
                  color={message.isStarred ? colors.starActive : colors.textSecondary}
                  fill={message.isStarred ? colors.starActive : "transparent"}
                />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleArchive}
                style={styles.navActionButton}
                accessibilityRole="button"
                accessibilityLabel="Archive"
              >
                <Archive size={22} color={colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={offerSnooze}
                style={styles.navActionButton}
                accessibilityRole="button"
                accessibilityLabel="Snooze"
              >
                <AlarmClock size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity
            onPress={message.isScheduled ? handleDeleteScheduled : handleDelete}
            style={styles.navActionButton}
            accessibilityRole="button"
            accessibilityLabel={message.isScheduled ? "Cancel scheduled send" : "Delete"}
          >
            <Trash2 size={22} color={colors.danger} />
          </TouchableOpacity>
          {!message.isScheduled && (
            <TouchableOpacity
              onPress={openMore}
              style={styles.navActionButton}
              accessibilityRole="button"
              accessibilityLabel="More actions"
            >
              <MoreVertical size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView style={styles.scrollArea}>
        {/* Draft Message Banner */}
        {isDraft && (
          <View
            style={[
              styles.scheduledBanner,
              {
                backgroundColor: isDark ? "#1E293B" : "#F1F5F9",
                borderColor: colors.border,
              },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 10 }}>
              <FileText size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.primary }}>
                  Draft
                </Text>
                <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                  This message is a saved draft. You can continue editing or send it.
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Scheduled Message Banner */}
        {message.isScheduled && (
          <View
            style={[
              styles.scheduledBanner,
              {
                backgroundColor: colors.primaryLight,
                borderColor: colors.primary,
              },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 10 }}>
              <Clock size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.primary }}>
                  Scheduled to send
                </Text>
                <Text style={{ fontSize: 12, color: colors.textPrimary, marginTop: 2 }}>
                  {format(parseISO(message.scheduledAt || message.date), "PPP 'at' p")}{" "}
                  ({message.timezone || "Device Timezone"})
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Email Metadata Header */}
        <View
          style={[styles.metaSection, { borderBottomColor: colors.border }]}
        >
          <Text selectable style={[styles.subjectTitle, { color: colors.textPrimary }]}>
            {showTranslated && translatedData?.subject
              ? translatedData.subject
              : message.subject || "(No Subject)"}
          </Text>

          {/* Account & Folder Badges */}
          <View style={styles.badgeRow}>
            {showTranslated && translatedData && (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary,
                    flexDirection: "row",
                    alignItems: "center",
                  },
                ]}
              >
                <Languages
                  size={11}
                  color={colors.primary}
                  style={{ marginRight: 3 }}
                />
                <Text
                  style={[
                    styles.badgeText,
                    { color: colors.primary, fontWeight: "600" },
                  ]}
                >
                  {translatedData.detectedLanguage} → EN
                </Text>
              </View>
            )}
            {message.account?.label && (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: colors.surfaceHighlight,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[styles.badgeText, { color: colors.textSecondary }]}
                >
                  {message.account.label}
                </Text>
              </View>
            )}
            {message.folder?.name && (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: colors.surfaceHighlight,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[styles.badgeText, { color: colors.textSecondary }]}
                >
                  {message.folder.name}
                </Text>
              </View>
            )}
          </View>

          {/* Sender & Recipient Details */}
          {(() => {
            const parsedTo = parseAddressesList(message.toAddresses);
            const parsedCc = parseAddressesList(message.ccAddresses);
            const parsedBcc = parseAddressesList(message.bccAddresses);

            return (
              <View style={styles.senderRow}>
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: colors.primaryLight },
                  ]}
                >
                  <Text style={[styles.avatarText, { color: colors.primary }]}>
                    {(message.fromName || message.fromAddress)
                      .charAt(0)
                      .toUpperCase()}
                  </Text>
                </View>

                <View style={styles.senderInfo}>
                  <Text selectable style={[styles.senderName, { color: colors.textPrimary }]}>
                    {message.fromName || message.fromAddress}
                  </Text>
                  <Text selectable style={[styles.senderEmail, { color: colors.textMuted }]}>
                    {message.fromAddress}
                  </Text>

                  {parsedTo.length > 0 && (
                    <View style={styles.recipientRow}>
                      <Text style={[styles.recipientLabel, { color: colors.textMuted }]}>To: </Text>
                      <Text selectable style={[styles.recipientValue, { color: colors.textSecondary }]}>
                        {parsedTo.join(", ")}
                      </Text>
                    </View>
                  )}

                  {parsedCc.length > 0 && (
                    <View style={styles.recipientRow}>
                      <Text style={[styles.recipientLabel, { color: colors.textMuted }]}>Cc: </Text>
                      <Text selectable style={[styles.recipientValue, { color: colors.textSecondary }]}>
                        {parsedCc.join(", ")}
                      </Text>
                    </View>
                  )}

                  {parsedBcc.length > 0 && (
                    <View style={styles.recipientRow}>
                      <Text style={[styles.recipientLabel, { color: colors.textMuted }]}>Bcc: </Text>
                      <Text selectable style={[styles.recipientValue, { color: colors.textSecondary }]}>
                        {parsedBcc.join(", ")}
                      </Text>
                    </View>
                  )}

                  <Text selectable style={[styles.dateFormatted, { color: colors.textMuted }]}>
                    {formatDate(message.date)}
                  </Text>
                </View>
              </View>
            );
          })()}
        </View>

        {/* Translation Banner / Action */}
        {showTranslated && translatedData ? (
          <View
            style={[
              styles.translationBanner,
              {
                backgroundColor: isDark
                  ? "rgba(37, 99, 235, 0.15)"
                  : "#EFF6FF",
                borderColor: isDark
                  ? "rgba(37, 99, 235, 0.35)"
                  : "#BFDBFE",
              },
            ]}
          >
            <View style={styles.translationBannerRow}>
              <Languages size={16} color={colors.primary} />
              <Text
                style={[
                  styles.translationBannerText,
                  { color: isDark ? "#93C5FD" : "#1E40AF" },
                ]}
              >
                Translated from{" "}
                <Text style={{ fontWeight: "700" }}>
                  {translatedData.detectedLanguage}
                </Text>{" "}
                to English
              </Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setShowTranslated(false)}
              style={[
                styles.viewOriginalBtn,
                { backgroundColor: isDark ? "#1E293B" : "#DBEAFE" },
              ]}
            >
              <Text
                style={[
                  styles.viewOriginalBtnText,
                  { color: colors.primary },
                ]}
              >
                View Original
              </Text>
            </TouchableOpacity>
          </View>
        ) : translatedData ? (
          <View style={styles.translateActionContainer}>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setShowTranslated(true)}
              style={[
                styles.translateButton,
                {
                  backgroundColor: isDark
                    ? "rgba(37, 99, 235, 0.15)"
                    : "#EFF6FF",
                  borderColor: isDark ? "#1D4ED8" : "#BFDBFE",
                },
              ]}
            >
              <Languages
                size={14}
                color={colors.primary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.translateButtonText,
                  { color: colors.primary },
                ]}
              >
                Show Translation ({translatedData.detectedLanguage} → EN)
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.translateActionContainer}>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleTranslate}
              disabled={isTranslating}
              style={[
                styles.translateButton,
                {
                  backgroundColor: isDark
                    ? "rgba(37, 99, 235, 0.15)"
                    : "#EFF6FF",
                  borderColor: isDark ? "#1D4ED8" : "#BFDBFE",
                },
              ]}
            >
              {isTranslating ? (
                <ActivityIndicator
                  size="small"
                  color={colors.primary}
                  style={{ marginRight: 6 }}
                />
              ) : (
                <Languages
                  size={14}
                  color={colors.primary}
                  style={{ marginRight: 6 }}
                />
              )}
              <Text
                style={[
                  styles.translateButtonText,
                  { color: colors.primary },
                ]}
              >
                {isTranslating
                  ? "Translating to English..."
                  : "Translate to English"}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {translationError && (
          <View
            style={[
              styles.translationErrorBanner,
              {
                backgroundColor: isDark
                  ? "rgba(239, 68, 68, 0.15)"
                  : "#FEF2F2",
                borderColor: isDark
                  ? "rgba(239, 68, 68, 0.3)"
                  : "#FECACA",
              },
            ]}
          >
            <Text
              style={[styles.translationErrorText, { color: colors.danger }]}
            >
              Translation error: {translationError}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleTranslate}>
              <Text
                style={[
                  styles.retryText,
                  { color: colors.danger, fontWeight: "700" },
                ]}
              >
                Retry
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Spam Banner */}
        {isSpam && (
          <View
            style={[
              styles.spamBanner,
              {
                backgroundColor: isDark
                  ? "rgba(245, 158, 11, 0.15)"
                  : "#FEF3C7",
                borderColor: isDark
                  ? "rgba(245, 158, 11, 0.3)"
                  : "#FDE68A",
              },
            ]}
          >
            <View style={styles.spamBannerRow}>
              <ShieldAlert size={16} color="#D97706" />
              <Text
                style={[
                  styles.spamBannerText,
                  { color: isDark ? "#FCD34D" : "#92400E" },
                ]}
              >
                This conversation was classified as spam.
              </Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.notSpamBtn}
              onPress={handleToggleSpam}
              disabled={actionLoading}
            >
              <Inbox size={14} color="#FFFFFF" />
              <Text style={styles.notSpamBtnText}>
                Not Spam (Move to Inbox)
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Remote Image Privacy Banner: only for mail that has remote images */}
        {message.bodyHtml && blockRemoteImages(message.bodyHtml) !== message.bodyHtml ? (
          <View
            style={[
              styles.privacyBanner,
              {
                backgroundColor: isSenderTrusted
                  ? colors.primaryLight
                  : colors.warningLight,
              },
            ]}
          >
            <View style={styles.privacyBannerRow}>
              {isSenderTrusted ? (
                <ShieldCheck size={16} color={colors.primary} />
              ) : (
                <Shield size={16} color={colors.warning} />
              )}
              <Text
                style={[
                  styles.privacyBannerText,
                  { color: isSenderTrusted ? colors.primary : colors.warning },
                ]}
              >
                {isSenderTrusted
                  ? `Remote images automatically loaded from trusted sender ${cleanSenderEmail}.`
                  : loadRemoteImages
                    ? "Remote images loaded for this message."
                    : "Remote images are blocked to prevent senders from tracking you."}
              </Text>
            </View>
            {!loadRemoteImages && (
              <View style={styles.privacyBannerActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setLoadRemoteImages(true)}
                  style={[
                    styles.privacyBannerButton,
                    { backgroundColor: isDark ? "#452E0B" : "#FDE68A" },
                  ]}
                >
                  <Text
                    style={[
                      styles.privacyBannerButtonText,
                      { color: colors.warning },
                    ]}
                  >
                    Load Images
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleAlwaysTrustSender}
                  disabled={trustingSender}
                  style={[
                    styles.privacyBannerButton,
                    { backgroundColor: colors.primaryLight },
                  ]}
                >
                  <ShieldCheck size={12} color={colors.primary} />
                  <Text
                    style={[
                      styles.privacyBannerButtonText,
                      { color: colors.primary },
                    ]}
                  >
                    Always load from this sender
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}

        {/* Email Body Rendering */}
        <View style={styles.bodyContainer}>
          {(showTranslated && translatedData?.bodyHtml) ||
          (!showTranslated && message.bodyHtml) ? (
            <View style={styles.webViewWrapper}>
              {Platform.OS === "web" ? (
                <iframe
                  srcDoc={getRenderHtml()!}
                  style={{
                    width: "100%",
                    minHeight: 240,
                    border: "none",
                    backgroundColor: isDark ? "#111827" : "#FFFFFF",
                  }}
                  sandbox="allow-same-origin allow-popups"
                />
              ) : (
                <WebView
                  originWhitelist={["*"]}
                  source={{ html: getRenderHtml()! }}
                  style={[
                    styles.webView,
                    {
                      height: webViewHeight,
                      backgroundColor: isDark ? "#111827" : "#FFFFFF",
                    },
                  ]}
                  scalesPageToFit={false}
                  // The view is as tall as the mail, so this only pans sideways and after a pinch.
                  scrollEnabled
                  bounces={false}
                  overScrollMode="never"
                  directionalLockEnabled
                  nestedScrollEnabled
                  setDisplayZoomControls={false}
                  setSupportMultipleWindows={false}
                  onShouldStartLoadWithRequest={(request) => {
                    const action = linkAction(request.url);
                    if (action === "browser") Linking.openURL(request.url).catch(() => {});
                    if (action === "compose") composeTo(request.url);
                    return action === "load";
                  }}
                  onMessage={(event) => {
                    const height = Number(event.nativeEvent.data);
                    if (!Number.isNaN(height) && height > 0) {
                      setWebViewHeight(Math.ceil(height));
                    }
                  }}
                />
              )}
            </View>
          ) : (
            <Text
              selectable
              style={[styles.bodyPlaintext, { color: colors.textPrimary }]}
            >
              {(showTranslated && translatedData?.bodyText) ||
                message.bodyText ||
                "(No message body content)"}
            </Text>
          )}
        </View>

        {/* Attachments Section */}
        {message.attachments && message.attachments.length > 0 && (
          <View
            style={[
              styles.attachmentsSection,
              {
                borderTopColor: colors.border,
                backgroundColor: colors.surface,
              },
            ]}
          >
            <View style={styles.attachmentsHeader}>
              <Paperclip
                size={16}
                color={colors.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[styles.attachmentsTitle, { color: colors.textPrimary }]}
              >
                Attachments ({message.attachments.length})
              </Text>
            </View>

            {message.attachments.map((att) => {
              const isDownloading = downloadingAttachmentId === att.id;
              return (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={att.id}
                  // iOS reads the row as one item, which hides its share button.
                  accessibilityActions={[{ name: "share", label: "Share" }]}
                  onAccessibilityAction={() => handleOpenAttachment(att, "share")}
                  disabled={isDownloading}
                  onPress={() => handleOpenAttachment(att)}
                  style={[
                    styles.attachmentItem,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <FileText
                    size={18}
                    color={colors.primary}
                    style={{ marginRight: 10 }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.attachmentFilename,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {att.filename}
                    </Text>
                    <Text
                      style={[
                        styles.attachmentMeta,
                        { color: colors.textMuted },
                      ]}
                    >
                      {att.size < 1024
                        ? `${att.size} B`
                        : att.size < 1024 * 1024
                          ? `${Math.round(att.size / 1024)} KB`
                          : `${(att.size / (1024 * 1024)).toFixed(1)} MB`}{" "}
                      · {att.contentType}
                    </Text>
                  </View>
                  {isDownloading ? (
                    <View style={styles.downloadIconBtn}>
                      <ActivityIndicator size="small" color={colors.primary} />
                    </View>
                  ) : (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`Share ${att.filename}`}
                      onPress={() => handleOpenAttachment(att, "share")}
                      style={styles.downloadIconBtn}
                    >
                      <Share2 size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Bottom Action Bar */}
      {isDraft ? (
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => router.push(`/compose?draftId=${message.id}`)}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.primaryDark, flex: 1.2 },
            ]}
          >
            <FileText
              size={18}
              color="#FFFFFF"
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: "#FFFFFF", fontWeight: "700" }]}
            >
              Edit Draft
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={async () => {
              Alert.alert(
                "Discard Draft",
                "Are you sure you want to discard this draft?",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Discard",
                    style: "destructive",
                    onPress: async () => {
                      try {
                        await api.messages.draft.delete(message.id);
                        router.back();
                      } catch (err: any) {
                        Alert.alert("Error", err.message || "Failed to discard draft");
                      }
                    },
                  },
                ],
              );
            }}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.dangerLight || "#FEE2E2", flex: 0.9 },
            ]}
          >
            <Trash2
              size={18}
              color={colors.danger}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: colors.danger }]}
            >
              Discard
            </Text>
          </TouchableOpacity>
        </View>
      ) : message.isScheduled ? (
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => router.push(`/compose?scheduledId=${message.id}`)}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.primaryDark, flex: 1.2 },
            ]}
          >
            <Clock
              size={18}
              color="#FFFFFF"
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: "#FFFFFF", fontWeight: "700" }]}
            >
              Edit Schedule
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleSendNow}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.surfaceHighlight, flex: 1 },
            ]}
          >
            <Send
              size={18}
              color={colors.textPrimary}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: colors.textPrimary }]}
            >
              Send Now
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleDeleteScheduled}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.dangerLight || "#FEE2E2", flex: 0.9 },
            ]}
          >
            <Trash2
              size={18}
              color={colors.danger}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: colors.danger }]}
            >
              Cancel
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleReply}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: !preferences.defaultReplyAll ? colors.primaryDark : colors.surfaceHighlight },
            ]}
          >
            <Reply
              size={18}
              color={!preferences.defaultReplyAll ? "#FFFFFF" : colors.textPrimary}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: !preferences.defaultReplyAll ? "#FFFFFF" : colors.textPrimary }]}
            >
              Reply
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleReplyAll}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: preferences.defaultReplyAll ? colors.primaryDark : colors.surfaceHighlight },
            ]}
          >
            <ReplyAll
              size={18}
              color={preferences.defaultReplyAll ? "#FFFFFF" : colors.textPrimary}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: preferences.defaultReplyAll ? "#FFFFFF" : colors.textPrimary }]}
            >
              Reply All
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleForward}
            style={[
              styles.bottomActionBtn,
              { backgroundColor: colors.surfaceHighlight },
            ]}
          >
            <Forward
              size={18}
              color={colors.textPrimary}
              style={{ marginRight: 6 }}
            />
            <Text
              style={[styles.bottomActionText, { color: colors.textPrimary }]}
            >
              Forward
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <ActionSheet sheet={sheet} onClose={() => setSheet(null)} />

      <MoveFolderModal
        visible={moveModalVisible}
        onClose={() => setMoveModalVisible(false)}
        onSelectDestination={handleMoveToFolder}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scheduledBanner: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.md,
    padding: Spacing.md,
    borderRadius: 12,
    borderWidth: 1,
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  navActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  navActionButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    marginTop: Spacing.md,
    fontSize: Typography.sizes.sm,
  },
  errorText: {
    fontSize: Typography.sizes.base,
    marginBottom: Spacing.md,
  },
  retryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  scrollArea: {
    flex: 1,
  },
  metaSection: {
    padding: Spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  subjectTitle: {
    fontSize: Typography.sizes.lg,
    fontWeight: Typography.weights.bold,
    lineHeight: 26,
    marginBottom: Spacing.sm,
  },
  badgeRow: {
    flexDirection: "row",
    marginBottom: Spacing.md,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    marginRight: 6,
  },
  badgeText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  senderRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    marginRight: Spacing.md,
  },
  avatarText: {
    fontSize: Typography.sizes.md,
    fontWeight: Typography.weights.bold,
  },
  senderInfo: {
    flex: 1,
  },
  senderName: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.semibold,
  },
  senderEmail: {
    fontSize: Typography.sizes.xs,
    marginTop: 1,
  },
  dateFormatted: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
  recipientRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    marginTop: 2,
  },
  recipientLabel: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  recipientValue: {
    fontSize: Typography.sizes.xs,
    flexShrink: 1,
  },
  bodyContainer: {
    padding: Spacing.lg,
    minHeight: 240,
  },
  spamBanner: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    borderRadius: 10,
    borderWidth: 1,
    padding: Spacing.sm,
    gap: 10,
  },
  spamBannerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  spamBannerText: {
    flex: 1,
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  notSpamBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#047857",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    gap: 6,
  },
  notSpamBtnText: {
    color: "#FFFFFF",
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  privacyBanner: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    borderRadius: 10,
    padding: Spacing.sm,
  },
  privacyBannerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  privacyBannerText: {
    flex: 1,
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  privacyBannerActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  privacyBannerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  privacyBannerButtonText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  webViewWrapper: {
    minHeight: 300,
    width: "100%",
  },
  webView: {
    minHeight: 300,
    width: "100%",
  },
  bodyPlaintext: {
    fontSize: Typography.sizes.base,
    lineHeight: 22,
  },
  attachmentsSection: {
    padding: Spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  attachmentsHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: Spacing.md,
  },
  attachmentsTitle: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  attachmentItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: Spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: Spacing.sm,
  },
  attachmentFilename: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.medium,
  },
  attachmentMeta: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
  downloadIconBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 6,
  },
  bottomActionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bottomActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    flex: 1,
    marginHorizontal: 4,
  },
  bottomActionText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  translateActionContainer: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
  },
  translateButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  translateButtonText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  translationBanner: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    borderRadius: 10,
    borderWidth: 1,
    padding: Spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  translationBannerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  translationBannerText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
    flexShrink: 1,
  },
  viewOriginalBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginLeft: 8,
  },
  viewOriginalBtnText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.bold,
  },
  translationErrorBanner: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    borderRadius: 10,
    borderWidth: 1,
    padding: Spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  translationErrorText: {
    fontSize: Typography.sizes.xs,
    flex: 1,
  },
  retryText: {
    fontSize: Typography.sizes.xs,
    marginLeft: 8,
  },
});
