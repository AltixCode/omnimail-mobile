import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { ThemedSwitch } from "../src/components/ThemedSwitch";
import { useLocalSearchParams } from "expo-router";
import { Pencil, Play, Plus, Trash2, X } from "lucide-react-native";
import { Button } from "../src/components/Button";
import { Choices, FormScreen, IconButton, Section, Toggle, formStyles, useInputStyle } from "../src/components/FormParts";
import { useTheme } from "../src/context/ThemeContext";
import { api } from "../src/services/api";
import { errorMessage, runAction } from "../src/services/feedback";
import { ownFolders } from "../src/services/folders";
import {
  FIELD_LABELS,
  FILING_LABELS,
  OP_LABELS,
  describeRule,
  emptyRule,
  filingOf,
  ruleForSender,
  ruleProblem,
  setField,
  setFiling,
  toggleAction,
  type Rule,
  type RuleCondition,
  type RuleField,
  type RuleInput,
  type RuleOp,
} from "../src/services/rules";
import type { Folder } from "../src/types";

interface RuleAccount {
  id: string;
  label: string;
  folders: Folder[];
}

const options = <K extends string>(labels: Record<K, string>) =>
  (Object.entries(labels) as [K, string][]).map(([value, label]) => ({ value, label }));

export default function FiltersScreen() {
  /** From an open message: start a rule for its sender. */
  const { sender } = useLocalSearchParams<{ sender?: string }>();
  const { colors } = useTheme();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [accounts, setAccounts] = useState<RuleAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; rule: RuleInput } | null>(
    sender ? { rule: ruleForSender(sender) } : null,
  );

  const load = useCallback(
    () =>
      api.rules.list().then(
        (res) => {
          setRules(res.rules);
          setError(null);
        },
        (err) => setError(errorMessage(err)),
      ),
    [],
  );
  useEffect(() => {
    void load();
    api.folders.list().then((res) => setAccounts(res.accounts || []), (err) => setError(errorMessage(err)));
  }, [load]);

  const change = async (label: string, success: string, run: () => Promise<unknown>) => {
    await runAction({ label, success, run, retryDelaysMs: [], onRetrySuccess: load });
    await load();
  };

  const confirmDelete = (rule: Rule) =>
    Alert.alert(`Delete the rule "${rule.name}"?`, "Mail it already moved stays where it is.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void change("Delete rule", "Rule deleted", () => api.rules.remove(rule.id)) },
    ]);

  if (editing) {
    return (
      <RuleForm
        id={editing.id}
        initial={editing.rule}
        accounts={accounts}
        onDone={() => {
          setEditing(null);
          void load();
        }}
      />
    );
  }

  return (
    <FormScreen title="Rules and blocked senders">
      <Section title="Rules" hint="Run in this order on new inbox mail, also when OmniMail is closed.">
        {error ? (
          <Text accessibilityRole="alert" style={[formStyles.block, { color: colors.danger }]}>{error}</Text>
        ) : !rules ? (
          <ActivityIndicator style={formStyles.block} color={colors.primary} />
        ) : rules.length === 0 ? (
          <Text style={[formStyles.block, { color: colors.textSecondary }]}>
            No rules yet. A rule can file, star or mark mail by sender, subject or text.
          </Text>
        ) : null}
        {rules?.map((rule) => (
          <View key={rule.id} style={formStyles.block}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={formStyles.toggleText}>
                <Text style={[formStyles.label, { color: colors.textPrimary }]}>{rule.name}</Text>
                <Text style={[formStyles.detail, { color: colors.textSecondary }]}>{describeRule(rule)}</Text>
              </View>
              <ThemedSwitch label={`Rule ${rule.name}`}
                value={rule.enabled}
                onChange={(enabled) =>
                  void change("Change rule", enabled ? "Rule on" : "Rule off", () => api.rules.update(rule.id, { enabled }))
                }
              />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <IconButton
                label={`Run ${rule.name} on the inbox now`}
                onPress={() =>
                  void runAction({
                    label: "Run rule",
                    loading: "Running the rule…",
                    success: ({ matched }) => `${matched} message${matched === 1 ? "" : "s"} matched`,
                    retryDelaysMs: [],
                    run: () => api.rules.run(rule.id),
                  })
                }
              >
                <Play size={18} color={colors.textSecondary} />
              </IconButton>
              <IconButton label={`Edit ${rule.name}`} onPress={() => setEditing({ id: rule.id, rule })}>
                <Pencil size={18} color={colors.textSecondary} />
              </IconButton>
              <IconButton label={`Delete ${rule.name}`} onPress={() => confirmDelete(rule)}>
                <Trash2 size={18} color={colors.danger} />
              </IconButton>
            </View>
          </View>
        ))}
        <AddRow label="New rule" onPress={() => setEditing({ rule: emptyRule() })} />
      </Section>
      <BlockedSenders />
    </FormScreen>
  );
}

function AddRow({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity accessibilityRole="button" style={formStyles.addRow} onPress={onPress}>
      <Plus size={18} color={colors.primary} />
      <Text style={[formStyles.label, { color: colors.primary }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function RuleForm({ id, initial, accounts, onDone }: {
  id?: string;
  initial: RuleInput;
  accounts: RuleAccount[];
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const inputStyle = useInputStyle();
  const [rule, setRule] = useState<RuleInput>(() => ({
    name: initial.name,
    accountId: initial.accountId,
    match: initial.match,
    conditions: initial.conditions,
    actions: initial.actions,
  }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (patch: Partial<RuleInput>) => setRule((r) => ({ ...r, ...patch }));
  const setCondition = (index: number, next: RuleCondition) =>
    change({ conditions: rule.conditions.map((c, i) => (i === index ? next : c)) });

  const filing = filingOf(rule);
  const paths = new Set(
    accounts.filter((a) => !rule.accountId || a.id === rule.accountId).flatMap((a) => ownFolders(a.folders).map((f) => f.path)),
  );
  // A folder that is gone stays visible, so that saving does not silently change the rule.
  if (filing.startsWith("move:")) paths.add(filing.slice(5));

  const save = async () => {
    const problem = ruleProblem(rule);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      await (id ? api.rules.update(id, rule) : api.rules.create(rule));
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <FormScreen title={id ? "Edit rule" : "New rule"} onBack={onDone}>
      <Section title="Name">
        <View style={formStyles.block}>
          <TextInput
            accessibilityLabel="Rule name"
            style={[inputStyle, { marginTop: 0 }]}
            maxLength={100}
            placeholder="For example: Invoices"
            placeholderTextColor={colors.textMuted}
            value={rule.name}
            onChangeText={(name) => change({ name })}
          />
        </View>
        {accounts.length > 1 ? (
          <Choices
            label="For"
            value={rule.accountId}
            options={[{ value: null as string | null, label: "All accounts" }, ...accounts.map((a) => ({ value: a.id as string | null, label: a.label }))]}
            onChange={(accountId) => change({ accountId })}
          />
        ) : null}
      </Section>

      <Section title="If">
        {rule.conditions.length > 1 ? (
          <Choices
            label="Match"
            value={rule.match}
            options={[
              { value: "all", label: "All of these" },
              { value: "any", label: "Any of these" },
            ]}
            onChange={(match) => change({ match })}
          />
        ) : null}
        {rule.conditions.map((c, i) => (
          <View key={i} style={formStyles.block}>
            <Choices label={`Condition ${i + 1}`} value={c.field} options={options<RuleField>(FIELD_LABELS)} onChange={(field) => setCondition(i, setField(c, field))} />
            {c.field === "attachment" ? (
              <Choices
                label="Attachment"
                value={c.value}
                options={[
                  { value: "yes", label: "is there" },
                  { value: "no", label: "is not there" },
                ]}
                onChange={(value) => setCondition(i, { ...c, value })}
              />
            ) : (
              <>
                <Choices label="Comparison" value={c.op} options={options<RuleOp>(OP_LABELS)} onChange={(op) => setCondition(i, { ...c, op })} />
                <TextInput
                  accessibilityLabel={`Text for condition ${i + 1}`}
                  style={inputStyle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={500}
                  placeholder="Text to look for"
                  placeholderTextColor={colors.textMuted}
                  value={c.value}
                  onChangeText={(value) => setCondition(i, { ...c, value })}
                />
              </>
            )}
            {rule.conditions.length > 1 ? (
              <TouchableOpacity
                accessibilityRole="button"
                style={formStyles.addRow}
                onPress={() => change({ conditions: rule.conditions.filter((_, j) => j !== i) })}
              >
                <X size={18} color={colors.danger} />
                <Text style={[formStyles.label, { color: colors.danger }]}>Remove condition</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ))}
        {rule.conditions.length < 20 ? (
          <AddRow
            label="Add condition"
            onPress={() => change({ conditions: [...rule.conditions, { field: "subject", op: "contains", value: "" }] })}
          />
        ) : null}
      </Section>

      <Section title="Then">
        <Choices
          label="Where to file it"
          value={filing}
          options={[...options(FILING_LABELS), ...[...paths].sort().map((path) => ({ value: `move:${path}`, label: `Move to ${path}` }))]}
          onChange={(value) => setRule((r) => setFiling(r, value))}
        />
        <Toggle label="Mark as read" value={rule.actions.some((a) => a.type === "mark_read")} onChange={(on) => setRule((r) => toggleAction(r, "mark_read", on))} />
        <Toggle label="Star it" value={rule.actions.some((a) => a.type === "star")} onChange={(on) => setRule((r) => toggleAction(r, "star", on))} />
      </Section>

      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>{error}</Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Button title="Cancel" variant="secondary" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Save rule" onPress={() => void save()} loading={saving} style={{ flex: 1 }} />
      </View>
    </FormScreen>
  );
}

function BlockedSenders() {
  const { colors } = useTheme();
  const inputStyle = useInputStyle();
  const [senders, setSenders] = useState<{ email: string }[]>([]);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () => api.blockedSenders.list().then((res) => setSenders(res.senders), (err) => setError(errorMessage(err))),
    [],
  );
  useEffect(() => void load(), [load]);

  const block = async () => {
    if (!email.trim()) return;
    setError(null);
    try {
      await api.blockedSenders.add(email.trim());
      setEmail("");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Section title="Blocked senders" hint="Their new mail goes straight to Spam, without a notification.">
      <View style={formStyles.block}>
        <TextInput
          accessibilityLabel="Address or @domain to block"
          style={[inputStyle, { marginTop: 0 }]}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder="name@example.com or @example.com"
          placeholderTextColor={colors.textMuted}
          value={email}
          onChangeText={setEmail}
          onSubmitEditing={() => void block()}
          returnKeyType="done"
        />
        {email.trim() ? <Button title="Block" onPress={() => void block()} style={{ marginTop: 8 }} /> : null}
        {error ? (
          <Text accessibilityRole="alert" style={[formStyles.detail, { color: colors.danger }]}>{error}</Text>
        ) : null}
      </View>
      {senders.map((s) => (
        <View key={s.email} style={formStyles.toggleRow}>
          <Text style={[formStyles.toggleText, formStyles.label, { color: colors.textPrimary }]}>{s.email}</Text>
          <IconButton
            label={`Unblock ${s.email}`}
            onPress={() =>
              void runAction({
                label: "Unblock",
                success: `${s.email} unblocked`,
                run: () => api.blockedSenders.remove(s.email),
                onRetrySuccess: load,
              }).then(load)
            }
          >
            <X size={18} color={colors.textSecondary} />
          </IconButton>
        </View>
      ))}
    </Section>
  );
}
