import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Pressable,
} from "react-native";
import { format, isToday, isYesterday, parseISO } from "date-fns";
import {
  Star,
  Paperclip,
  Calendar,
  Mail,
  CheckCircle2,
  Circle,
  Clock,
} from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { cardLabel } from "../services/cardLabel";
import { usePreferences } from "../context/PreferencesContext";
import type { SwipeSpec } from "../services/swipe";
import { MessageListItem } from "../types";
import { Spacing, Typography } from "../constants/theme";

interface MessageCardProps {
  message: MessageListItem;
  onPress: () => void;
  onLongPress?: () => void;
  onToggleStar?: () => void;
  onToggleRead?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  selectMode?: boolean;
  selected?: boolean;
  /** Offered to screen readers, which cannot perform the swipe itself. */
  swipeActions?: SwipeSpec[];
  onSwipeAction?: (action: SwipeSpec["action"]) => void;
}

export function MessageCard({
  message,
  onPress,
  onLongPress,
  onToggleStar,
  selectMode,
  selected,
  swipeActions = [],
  onSwipeAction,
}: MessageCardProps) {
  const { colors } = useTheme();
  const { preferences } = usePreferences();
  const compact = preferences.density === "compact";
  const snoozedUntil =
    message.snoozedUntil && new Date(message.snoozedUntil).getTime() > Date.now()
      ? message.snoozedUntil
      : null;

  const formatDate = (dateStr: string) => {
    try {
      const date = parseISO(message.scheduledAt || dateStr);
      if (message.isScheduled) {
        return format(date, "MMM d, h:mm a");
      }
      if (isToday(date)) {
        return format(date, "h:mm a");
      }
      if (isYesterday(date)) {
        return "Yesterday";
      }
      return format(date, "MMM d");
    } catch {
      return "";
    }
  };

  let senderDisplayName =
    message.fromName || message.fromAddress.split("@")[0] || "Unknown";
  if (message.isScheduled) {
    let toStr = message.toAddresses || "";
    try {
      const parsed = JSON.parse(toStr);
      if (Array.isArray(parsed)) toStr = parsed.join(", ");
    } catch {}
    senderDisplayName = `To: ${toStr}`;
  }

  return (
    <Pressable
      accessibilityRole={selectMode ? "checkbox" : "button"}
      accessibilityState={selectMode ? { checked: !!selected } : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityLabel={cardLabel(message, senderDisplayName, formatDate(message.date))}
      // A screen reader reads the card as one item, so its buttons are offered as actions.
      accessibilityActions={[
        ...swipeActions.map((spec) => ({ name: spec.action, label: spec.label })),
        ...(onToggleStar ? [{ name: "toggleStar", label: message.isStarred ? "Remove star" : "Add star" }] : []),
      ]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) =>
        actionName === "toggleStar" ? onToggleStar?.() : onSwipeAction?.(actionName as SwipeSpec["action"])
      }
      style={({ pressed }) => [
        styles.card,
        compact && styles.cardCompact,
        {
          backgroundColor: pressed
            ? colors.surfaceHighlight
            : message.isRead
              ? colors.surface
              : colors.surfaceElevated,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={[styles.leftColumn, selectMode && styles.leftColumnSelect]}>
        {selectMode ? (
          <View style={styles.selectSlot}>
            {selected ? (
              <CheckCircle2
                size={20}
                color="#FFFFFF"
                fill={colors.primaryDark}
              />
            ) : (
              <Circle size={20} color={colors.textMuted} />
            )}
          </View>
        ) : (
          <View style={styles.unreadIndicatorSlot}>
            {!message.isRead && (
              <View
                style={[
                  styles.unreadDot,
                  { backgroundColor: colors.unreadDot },
                ]}
              />
            )}
          </View>
        )}
      </View>

      <View style={styles.contentColumn}>
        <View style={styles.topRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.senderText,
              {
                color: colors.textPrimary,
                fontWeight: message.isRead
                  ? Typography.weights.medium
                  : Typography.weights.bold,
              },
            ]}
          >
            {senderDisplayName}
          </Text>

          <View style={styles.dateAndIcons}>
            {message.hasAttachments && (
              <Paperclip
                size={14}
                color={colors.textMuted}
                style={styles.attachmentIcon}
              />
            )}
            {message.hasCalendarInvite && (
              <Calendar
                size={14}
                color={colors.primary}
                style={styles.attachmentIcon}
              />
            )}
            <Text
              style={[
                styles.dateText,
                {
                  color: message.isRead ? colors.textMuted : colors.primary,
                  fontWeight: message.isRead
                    ? Typography.weights.regular
                    : Typography.weights.semibold,
                },
              ]}
            >
              {formatDate(message.date)}
            </Text>
          </View>
        </View>

        <View style={styles.subjectRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.subjectText,
              {
                color: colors.textPrimary,
                fontWeight: message.isRead
                  ? Typography.weights.regular
                  : Typography.weights.bold,
              },
            ]}
          >
            {message.subject || "(No Subject)"}
          </Text>

          {onToggleStar && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={message.isStarred ? "Remove star" : "Add star"}
              onPress={onToggleStar}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.starButton}
            >
              <Star
                size={18}
                color={
                  message.isStarred ? colors.starActive : colors.starInactive
                }
                fill={message.isStarred ? colors.starActive : "transparent"}
              />
            </TouchableOpacity>
          )}
        </View>

        {message.snippet && preferences.previewLines > 0 ? (
          <Text
            numberOfLines={preferences.previewLines}
            style={[styles.snippetText, { color: colors.textSecondary }]}
          >
            {message.snippet}
          </Text>
        ) : null}

        {snoozedUntil ? (
          <Text style={[styles.snoozedText, { color: colors.textSecondary }]}>
            Snoozed until {format(parseISO(snoozedUntil), "EEE, MMM d, h:mm a")}
          </Text>
        ) : null}

        {message.account?.label && !compact ? (
          <View style={styles.footerRow}>
            {message.isScheduled && (
              <View
                style={[
                  styles.accountBadge,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 3,
                    marginRight: 6,
                  },
                ]}
              >
                <Clock size={11} color={colors.primary} />
                <Text
                  style={[styles.accountBadgeText, { color: colors.primary, fontWeight: "600" }]}
                >
                  Scheduled
                </Text>
              </View>
            )}
            <View
              style={[
                styles.accountBadge,
                {
                  backgroundColor: colors.surfaceHighlight,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[styles.accountBadgeText, { color: colors.textMuted }]}
              >
                {message.account.label}
              </Text>
            </View>
            {message.folder?.name &&
              message.folder.name.toUpperCase() !== "INBOX" && (
                <View
                  style={[
                    styles.accountBadge,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.borderSubtle,
                      marginLeft: 6,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.accountBadgeText,
                      { color: colors.textMuted },
                    ]}
                  >
                    {message.folder.name}
                  </Text>
                </View>
              )}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardCompact: {
    paddingVertical: Spacing.sm,
  },
  snoozedText: {
    fontSize: Typography.sizes.xs,
    marginBottom: 4,
  },
  leftColumn: {
    width: 14,
    paddingTop: 4,
    alignItems: "center",
  },
  leftColumnSelect: {
    width: 28,
  },
  unreadIndicatorSlot: {
    width: 8,
    height: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  selectSlot: {
    width: 20,
    height: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  contentColumn: {
    flex: 1,
    marginLeft: Spacing.xs,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 2,
  },
  senderText: {
    fontSize: Typography.sizes.base,
    flex: 1,
    marginRight: Spacing.sm,
  },
  dateAndIcons: {
    flexDirection: "row",
    alignItems: "center",
  },
  attachmentIcon: {
    marginRight: 4,
  },
  dateText: {
    fontSize: Typography.sizes.xs,
  },
  subjectRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  subjectText: {
    fontSize: Typography.sizes.sm,
    flex: 1,
    marginRight: Spacing.sm,
  },
  starButton: {
    padding: 2,
  },
  snippetText: {
    fontSize: Typography.sizes.sm,
    lineHeight: 18,
    marginBottom: 6,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  accountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  accountBadgeText: {
    fontSize: 10,
    fontWeight: Typography.weights.medium,
  },
});
