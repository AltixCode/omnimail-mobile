import React, { useEffect } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ThemedSwitch } from "./ThemedSwitch";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { Spacing, Typography } from "../constants/theme";

/** A settings page: back button, title and scrolling content that avoids the keyboard. */
export function FormScreen({ title, onBack, children }: {
  title: string;
  /** For a step inside a page: what Back does instead of leaving the page. */
  onBack?: () => void;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  useEffect(() => {
    if (!onBack) return;
    const button = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => button.remove();
  }, [onBack]);
  return (
    <SafeAreaView style={[formStyles.screen, { backgroundColor: colors.background }]} edges={["top", "left", "right"]}>
      <View style={[formStyles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack ?? (() => router.back())}
          style={formStyles.headerButton}
        >
          <ChevronLeft size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={[formStyles.title, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <View style={formStyles.headerButton} />
      </View>
      <KeyboardAvoidingView style={formStyles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={formStyles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function useInputStyle() {
  const { colors } = useTheme();
  return [
    formStyles.input,
    { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.background },
  ];
}

export function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={formStyles.section}>
      <Text accessibilityRole="header" style={[formStyles.sectionTitle, { color: colors.textSecondary }]}>
        {title}
      </Text>
      <View style={[formStyles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {children}
      </View>
      {hint ? <Text style={[formStyles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
    </View>
  );
}

export function Choices<T extends string | number | null>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={formStyles.block}>
      <Text style={[formStyles.label, { color: colors.textPrimary }]}>{label}</Text>
      <View style={formStyles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <TouchableOpacity
              key={String(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option.value)}
              style={[
                formStyles.chip,
                {
                  backgroundColor: selected ? colors.primaryDark : colors.surfaceHighlight,
                  borderColor: selected ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[formStyles.chipText, { color: selected ? "#FFFFFF" : colors.textPrimary }]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export function Toggle({
  label,
  detail,
  value,
  onChange,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable accessible={false} onPress={() => onChange(!value)} style={formStyles.toggleRow}>
      <View style={formStyles.toggleText}>
        <Text style={[formStyles.label, { color: colors.textPrimary }]}>{label}</Text>
        {detail ? <Text style={[formStyles.detail, { color: colors.textSecondary }]}>{detail}</Text> : null}
      </View>
      <ThemedSwitch label={label} value={value} onChange={onChange} />
    </Pressable>
  );
}

export const formStyles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: Typography.sizes.md, fontWeight: Typography.weights.bold },
  content: { padding: Spacing.lg, paddingBottom: 64 },
  section: { marginBottom: Spacing.xxl },
  sectionTitle: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
    marginBottom: Spacing.sm,
  },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: Spacing.md },
  hint: { fontSize: Typography.sizes.sm, marginTop: Spacing.sm },
  block: { paddingVertical: Spacing.md },
  label: { fontSize: Typography.sizes.base, fontWeight: Typography.weights.medium },
  detail: { fontSize: Typography.sizes.sm, marginTop: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm, marginTop: Spacing.sm },
  chip: {
    minHeight: 44,
    minWidth: 56,
    paddingHorizontal: Spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: { fontSize: Typography.sizes.sm, fontWeight: Typography.weights.semibold },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: Spacing.md, minHeight: 56, paddingVertical: Spacing.sm },
  toggleText: { flex: 1 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    minHeight: 44,
    marginTop: Spacing.sm,
    fontSize: Typography.sizes.base,
  },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  templateHeader: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  templateName: { flex: 1 },
  addRow: { flexDirection: "row", alignItems: "center", gap: Spacing.sm, minHeight: 48 },
});

export function IconButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={formStyles.headerButton}>
      {children}
    </TouchableOpacity>
  );
}
