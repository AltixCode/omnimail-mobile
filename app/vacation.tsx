import React, { useEffect, useState } from "react";
import { ActivityIndicator, Text, TextInput, View } from "react-native";
import { addDays, set } from "date-fns";
import { Button } from "../src/components/Button";
import { DateTimeField } from "../src/components/DateTimeField";
import { FormScreen, Section, Toggle, formStyles, useInputStyle } from "../src/components/FormParts";
import { useTheme } from "../src/context/ThemeContext";
import { api, type VacationReply } from "../src/services/api";
import { errorMessage, toast } from "../src/services/feedback";
import type { MailAccount } from "../src/types";

export default function VacationScreen() {
  const { colors } = useTheme();
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.accounts.list().then(
      (res) => setAccounts(res.accounts || []),
      (err) => setError(errorMessage(err)),
    );
  }, []);

  return (
    <FormScreen title="Vacation reply">
      <Text style={[formStyles.detail, { color: colors.textSecondary, marginBottom: 20 }]}>
        Answers people who write to you while you are away: once per person every four days, never to newsletters, mailing
        lists or other automatic mail.
      </Text>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text>
      ) : !accounts ? (
        <ActivityIndicator color={colors.primary} />
      ) : accounts.length === 0 ? (
        <Text style={{ color: colors.textSecondary }}>Connect a mail account first.</Text>
      ) : null}
      {accounts?.map((account) => <VacationForm key={account.id} account={account} />)}
    </FormScreen>
  );
}

const morning = (days: number) => set(addDays(new Date(), days), { hours: 8, minutes: 0, seconds: 0, milliseconds: 0 });

function VacationForm({ account }: { account: MailAccount }) {
  const { colors } = useTheme();
  const inputStyle = useInputStyle();
  const [form, setForm] = useState<VacationReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    api.vacation.get(account.id).then(
      (reply) => current && setForm(reply),
      (err) => current && setError(errorMessage(err)),
    );
    return () => void (current = false);
  }, [account.id]);

  const change = (patch: Partial<VacationReply>) => setForm((f) => f && { ...f, ...patch });

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.vacation.save(account.id, form);
      setForm(saved);
      toast.success(saved.enabled ? `Vacation reply is on for ${account.emailAddress}` : "Vacation reply is off");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title={account.emailAddress}>
      {form ? (
        <>
          <Toggle label="Reply automatically" detail={account.label} value={form.enabled} onChange={(enabled) => change({ enabled })} />
          {form.enabled ? (
            <>
              <View style={formStyles.block}>
                <Text style={[formStyles.label, { color: colors.textPrimary }]}>Subject</Text>
                <TextInput
                  accessibilityLabel="Subject"
                  style={inputStyle}
                  maxLength={200}
                  placeholder="Re: their subject"
                  placeholderTextColor={colors.textMuted}
                  value={form.subject}
                  onChangeText={(subject) => change({ subject })}
                />
              </View>
              <View style={formStyles.block}>
                <Text style={[formStyles.label, { color: colors.textPrimary }]}>Message</Text>
                <TextInput
                  accessibilityLabel="Message"
                  style={[inputStyle, formStyles.multiline]}
                  multiline
                  maxLength={10_000}
                  placeholder="I am away until…"
                  placeholderTextColor={colors.textMuted}
                  value={form.message}
                  onChangeText={(message) => change({ message })}
                />
              </View>
              <Toggle label="Start at a set time" value={form.start !== null} onChange={(on) => change({ start: on ? morning(1).toISOString() : null })} />
              {form.start ? (
                <DateTimeField label="From" value={new Date(form.start)} onChange={(date) => change({ start: date.toISOString() })} />
              ) : null}
              <Toggle label="Stop at a set time" value={form.end !== null} onChange={(on) => change({ end: on ? morning(7).toISOString() : null })} />
              {form.end ? (
                <DateTimeField label="Until" value={new Date(form.end)} onChange={(date) => change({ end: date.toISOString() })} />
              ) : null}
            </>
          ) : null}
        </>
      ) : error ? null : (
        <ActivityIndicator style={formStyles.block} color={colors.primary} />
      )}
      {error ? (
        <Text accessibilityRole="alert" style={[formStyles.detail, { color: colors.danger }]}>{error}</Text>
      ) : null}
      {form ? <Button title="Save" onPress={save} loading={saving} style={{ marginVertical: 12 }} /> : null}
    </Section>
  );
}
