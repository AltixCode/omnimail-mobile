import React from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { format } from "date-fns";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../context/ThemeContext";
import { snoozeOptions } from "../services/snooze";
import { Spacing, Typography } from "../constants/theme";

export interface SheetItem {
  label: string;
  detail?: string;
  destructive?: boolean;
  /** The item swaps the sheet's content, so the sheet must stay open. */
  keepOpen?: boolean;
  onPress: () => void;
}

export interface Sheet {
  title: string;
  subtitle?: string;
  items: SheetItem[];
}

/**
 * A menu of any length. (Android's alert dialog silently drops everything after
 * its third button.) Shown while `sheet` is not null.
 */
export function ActionSheet({ sheet, onClose }: { sheet: Sheet | null; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const choose = (item: SheetItem) => {
    if (item.keepOpen) {
      item.onPress();
      return;
    }
    onClose();
    // iOS cannot present another dialog while this one is still sliding away.
    setTimeout(item.onPress, Platform.OS === "ios" ? 400 : 0);
  };

  return (
    <Modal visible={sheet !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        style={styles.backdrop} accessibilityLabel="Close menu" onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + Spacing.sm }]}>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: colors.textPrimary }]}>
          {sheet?.title}
        </Text>
        {sheet?.subtitle ? (
          <Text numberOfLines={1} style={[styles.subtitle, { color: colors.textSecondary }]}>
            {sheet.subtitle}
          </Text>
        ) : null}
        <ScrollView bounces={false}>
          {sheet?.items.map((item) => (
            <Pressable
              key={item.label}
              accessibilityRole="button"
              onPress={() => choose(item)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceHighlight }]}
            >
              <Text style={[styles.label, { color: item.destructive ? colors.danger : colors.textPrimary }]}>
                {item.label}
              </Text>
              {item.detail ? (
                <Text style={[styles.detail, { color: colors.textSecondary }]}>{item.detail}</Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.row}>
          <Text style={[styles.label, { color: colors.primary }]}>Cancel</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/** "Remind me" choices, computed when the menu opens so "later today" is current. */
export function snoozeSheet(onPick: (until: Date) => void): Sheet {
  return {
    title: "Snooze until",
    items: snoozeOptions().map((option) => ({
      label: option.label,
      detail: format(option.until, "EEE h:mm a"),
      onPress: () => onPick(option.until),
    })),
  };
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(2, 6, 23, 0.45)" },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: Spacing.lg, maxHeight: "80%" },
  title: { fontSize: Typography.sizes.md, fontWeight: Typography.weights.bold, paddingHorizontal: Spacing.xl },
  subtitle: { fontSize: Typography.sizes.sm, paddingHorizontal: Spacing.xl, marginTop: 2 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.md,
    minHeight: 52,
    paddingHorizontal: Spacing.xl,
  },
  label: { fontSize: Typography.sizes.base, fontWeight: Typography.weights.medium },
  detail: { fontSize: Typography.sizes.sm },
});
