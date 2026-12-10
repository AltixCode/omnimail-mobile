import React, { useCallback, useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ChevronLeft, Plus, Trash2 } from "lucide-react-native";
import { useTheme } from "../src/context/ThemeContext";
import { usePreferences } from "../src/context/PreferencesContext";
import { api } from "../src/services/api";
import { runAction } from "../src/services/feedback";
import {
  MAX_TEMPLATES,
  MailTemplate,
  SWIPE_ACTIONS,
  SwipeAction,
  UNDO_SEND_CHOICES,
} from "../src/services/preferences";
import { MailAccount } from "../src/types";
import { Spacing, Typography } from "../src/constants/theme";

const SWIPE_LABELS: Record<SwipeAction, string> = {
  archive: "Archive",
  trash: "Delete",
  read: "Read / unread",
  star: "Star",
  spam: "Spam",
  snooze: "Snooze",
  none: "Off",
};

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.textSecondary }]}>
        {title}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {children}
      </View>
      {hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
    </View>
  );
}

function Choices<T extends string | number | null>({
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
    <View style={styles.block}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <TouchableOpacity
              key={String(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: selected ? colors.primary : colors.surfaceHighlight,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={[styles.chipText, { color: selected ? "#FFFFFF" : colors.textPrimary }]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function Toggle({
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
    <View style={styles.toggleRow}>
      <View style={styles.toggleText}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
        {detail ? <Text style={[styles.detail, { color: colors.textSecondary }]}>{detail}</Text> : null}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

export default function PreferencesScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { preferences, update } = usePreferences();
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [signatures, setSignatures] = useState<Record<string, string>>({});
  const [templates, setTemplates] = useState<MailTemplate[]>(preferences.templates);

  useEffect(() => {
    setTemplates(preferences.templates);
  }, [preferences.templates]);

  useEffect(() => {
    api.accounts
      .list()
      .then((res) => {
        setAccounts(res.accounts || []);
        setSignatures(Object.fromEntries((res.accounts || []).map((a) => [a.id, a.signature ?? ""])));
      })
      .catch((err) => console.warn("Could not load accounts:", err));
  }, []);

  const saveSignature = useCallback(
    async (account: MailAccount) => {
      const signature = signatures[account.id] ?? "";
      if (signature === (account.signature ?? "")) return;
      const ok = await runAction({
        label: "Save signature",
        success: "Signature saved",
        accountId: account.id,
        run: () => api.accounts.update(account.id, { signature }),
      });
      if (ok !== undefined) {
        setAccounts((list) => list.map((a) => (a.id === account.id ? { ...a, signature } : a)));
      }
    },
    [signatures],
  );

  const saveTemplates = (next: MailTemplate[]) => {
    setTemplates(next);
    // Half-typed templates without a name stay on screen until they have one.
    void update({ templates: next.filter((t) => t.name.trim()) });
  };
  const editTemplate = (id: string, patch: Partial<MailTemplate>) =>
    setTemplates((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const inputStyle = [
    styles.input,
    { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.background },
  ];

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={["top", "left", "right"]}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={styles.headerButton}
        >
          <ChevronLeft size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
          Preferences
        </Text>
        <View style={styles.headerButton} />
      </View>

      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Section title="Appearance">
            <Choices
              label="Theme"
              value={preferences.theme}
              options={[
                { value: "system", label: "Match phone" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
              onChange={(theme) => update({ theme })}
            />
            <Choices
              label="List spacing"
              value={preferences.density}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
              onChange={(density) => update({ density })}
            />
            <Choices
              label="Preview text"
              value={preferences.previewLines}
              options={[
                { value: 0, label: "None" },
                { value: 1, label: "1 line" },
                { value: 2, label: "2 lines" },
              ]}
              onChange={(previewLines) => update({ previewLines })}
            />
          </Section>

          <Section title="Notifications" hint="These apply to all your devices.">
            <Toggle
              label="Notify me about new mail"
              value={preferences.notifications}
              onChange={(notifications) => void update({ notifications })}
            />
            {preferences.notifications ? (
              <>
                <Choices
                  label="Show in the notification"
                  value={preferences.notificationPreview}
                  options={[
                    { value: "full", label: "Sender, subject, preview" },
                    { value: "subject", label: "Sender and subject" },
                    { value: "none", label: "Nothing" },
                  ]}
                  onChange={(notificationPreview) => void update({ notificationPreview })}
                />
                <Choices
                  label="Quick action button"
                  value={preferences.notificationAction}
                  options={[
                    { value: "archive", label: "Archive" },
                    { value: "trash", label: "Delete" },
                  ]}
                  onChange={(notificationAction) => void update({ notificationAction })}
                />
                <Toggle
                  label="Play a sound"
                  value={preferences.notificationSound}
                  onChange={(notificationSound) => void update({ notificationSound })}
                />
                {accounts.map((account) => (
                  <Toggle
                    key={account.id}
                    label={account.label}
                    detail={account.emailAddress}
                    value={!preferences.mutedAccountIds.includes(account.id)}
                    onChange={(on) =>
                      void update({
                        mutedAccountIds: on
                          ? preferences.mutedAccountIds.filter((id) => id !== account.id)
                          : [...preferences.mutedAccountIds, account.id],
                      })
                    }
                  />
                ))}
              </>
            ) : null}
          </Section>

          <Section title="Swipe actions">
            <Choices
              label="Swipe left"
              value={preferences.swipeLeft}
              options={SWIPE_ACTIONS.map((value) => ({ value, label: SWIPE_LABELS[value] }))}
              onChange={(swipeLeft) => update({ swipeLeft })}
            />
            <Choices
              label="Swipe right"
              value={preferences.swipeRight}
              options={SWIPE_ACTIONS.map((value) => ({ value, label: SWIPE_LABELS[value] }))}
              onChange={(swipeRight) => update({ swipeRight })}
            />
          </Section>

          <Section title="Reading">
            <Toggle
              label="Mark as read when opened"
              value={preferences.markReadOnOpen}
              onChange={(markReadOnOpen) => update({ markReadOnOpen })}
            />
            <Toggle
              label="Always load remote images"
              detail="Loading them can tell a sender you opened the mail."
              value={preferences.remoteImages === "always"}
              onChange={(on) => update({ remoteImages: on ? "always" : "ask" })}
            />
            <Toggle
              label="Ask before deleting"
              value={preferences.confirmDelete}
              onChange={(confirmDelete) => update({ confirmDelete })}
            />
          </Section>

          <Section title="Writing">
            <Choices
              label="Undo send"
              value={preferences.undoSendSeconds}
              options={UNDO_SEND_CHOICES.map((value) => ({ value, label: value ? `${value}s` : "Off" }))}
              onChange={(undoSendSeconds) => update({ undoSendSeconds })}
            />
            <Toggle
              label="Reply to everyone by default"
              value={preferences.defaultReplyAll}
              onChange={(defaultReplyAll) => update({ defaultReplyAll })}
            />
            {accounts.length > 1 && (
              <Choices
                label="Send new mail from"
                value={preferences.defaultAccountId}
                options={[
                  { value: null, label: "First account" },
                  ...accounts.map((a) => ({ value: a.id as string | null, label: a.label })),
                ]}
                onChange={(defaultAccountId) => update({ defaultAccountId })}
              />
            )}
          </Section>

          {accounts.length > 0 && (
            <Section title="Signatures" hint="Added under your message. Saved when you leave the box.">
              {accounts.map((account) => (
                <View key={account.id} style={styles.block}>
                  <Text style={[styles.label, { color: colors.textPrimary }]}>{account.label}</Text>
                  <TextInput
                    accessibilityLabel={`Signature for ${account.label}`}
                    style={[inputStyle, styles.multiline]}
                    multiline
                    maxLength={5000}
                    placeholder="No signature"
                    placeholderTextColor={colors.textMuted}
                    value={signatures[account.id] ?? ""}
                    onChangeText={(text) => setSignatures((all) => ({ ...all, [account.id]: text }))}
                    onBlur={() => saveSignature(account)}
                  />
                </View>
              ))}
            </Section>
          )}

          <Section title="Templates" hint="Reusable text you can drop into a message while writing.">
            {templates.map((template) => (
              <View key={template.id} style={styles.block}>
                <View style={styles.templateHeader}>
                  <TextInput
                    accessibilityLabel="Template name"
                    style={[inputStyle, styles.templateName]}
                    placeholder="Template name"
                    placeholderTextColor={colors.textMuted}
                    maxLength={100}
                    value={template.name}
                    onChangeText={(name) => editTemplate(template.id, { name })}
                    onBlur={() => saveTemplates(templates)}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Delete template ${template.name}`}
                    style={styles.headerButton}
                    onPress={() => saveTemplates(templates.filter((t) => t.id !== template.id))}
                  >
                    <Trash2 size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>
                <TextInput
                  accessibilityLabel="Template text"
                  style={[inputStyle, styles.multiline]}
                  multiline
                  placeholder="Text to insert"
                  placeholderTextColor={colors.textMuted}
                  value={template.body}
                  onChangeText={(body) => editTemplate(template.id, { body })}
                  onBlur={() => saveTemplates(templates)}
                />
              </View>
            ))}
            {templates.length < MAX_TEMPLATES && (
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.addRow}
                onPress={() =>
                  setTemplates((list) => [
                    ...list,
                    { id: `t-${Date.now().toString(36)}-${list.length}`, name: "", body: "" },
                  ])
                }
              >
                <Plus size={18} color={colors.primary} />
                <Text style={[styles.label, { color: colors.primary }]}>New template</Text>
              </TouchableOpacity>
            )}
          </Section>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
