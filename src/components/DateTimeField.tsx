import React from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { format } from "date-fns";
import { useTheme } from "../context/ThemeContext";
import { Spacing, Typography } from "../constants/theme";

/** A label with the phone's own date picker, and its time picker unless `dateOnly`. */
export function DateTimeField({
  label,
  value,
  onChange,
  minimumDate,
  dateOnly = false,
}: {
  label: string;
  value: Date;
  onChange: (value: Date) => void;
  minimumDate?: Date;
  dateOnly?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const open = (mode: "date" | "time") =>
    DateTimePickerAndroid.open({
      value,
      mode,
      minimumDate: mode === "date" ? minimumDate : undefined,
      onValueChange: (_event, date) => onChange(date),
      // Dismissing keeps the value.
      onDismiss: () => {},
    });

  const button = (mode: "date" | "time", text: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${mode}, ${text}`}
      onPress={() => open(mode)}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: colors.surfaceHighlight, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.value, { color: colors.textPrimary }]}>{text}</Text>
    </Pressable>
  );

  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      {Platform.OS === "ios" ? (
        <DateTimePicker
          accessibilityLabel={label}
          value={value}
          mode={dateOnly ? "date" : "datetime"}
          display="compact"
          minimumDate={minimumDate}
          themeVariant={isDark ? "dark" : "light"}
          accentColor={colors.primary}
          onValueChange={(_event, date) => onChange(date)}
        />
      ) : (
        <View style={styles.buttons}>
          {button("date", format(value, "EEE, MMM d, yyyy"))}
          {dateOnly ? null : button("time", format(value, "h:mm a"))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.sm,
    minHeight: 44,
    marginBottom: Spacing.md,
  },
  label: { fontSize: Typography.sizes.sm, fontWeight: Typography.weights.medium },
  buttons: { flexDirection: "row", gap: Spacing.sm },
  button: { minHeight: 44, paddingHorizontal: Spacing.md, borderRadius: 10, borderWidth: 1, justifyContent: "center" },
  value: { fontSize: Typography.sizes.sm, fontWeight: Typography.weights.semibold },
});
