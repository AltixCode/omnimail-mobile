import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, CheckCircle2, XCircle, RotateCw, Info, Loader } from "lucide-react-native";
import { useTheme } from "../src/context/ThemeContext";
import { api, type ActivityItem } from "../src/services/api";
import { errorMessage } from "../src/services/feedback";

const CATEGORIES = [
  { value: "", label: "Everything" },
  { value: "send", label: "Sending" },
  { value: "sync", label: "Sync" },
  { value: "action", label: "Mailbox" },
  { value: "account", label: "Accounts" },
  { value: "scheduled", label: "Scheduled" },
  { value: "client", label: "Apps" },
];

const STATUSES = [
  { value: "", label: "Any result" },
  { value: "failure", label: "Failures" },
  { value: "retry", label: "Retries" },
  { value: "success", label: "Successes" },
];

/**
 * Settings → Activity log: the same trail the web app shows. Every step of
 * every send (SMTP accepted, saved to the server's Sent folder, shown in
 * Sent), syncs, mailbox changes, account changes and failures reported by
 * the apps. "All steps" narrows to one send.
 */
export default function ActivityScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [traceId, setTraceId] = useState<string | null>(null);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(
    async (after?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.logs.list({
          limit: 50,
          category: category || undefined,
          status: status || undefined,
          correlationId: traceId || undefined,
          cursor: after || undefined,
        });
        setItems((prev) => (after ? [...prev, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [category, status, traceId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const tone = (s: string) =>
    s === "success" ? colors.success : s === "failure" ? colors.danger : s === "retry" ? colors.warning : colors.textSecondary;
  const iconFor = (s: string) =>
    s === "success" ? CheckCircle2 : s === "failure" ? XCircle : s === "retry" ? RotateCw : s === "started" ? Loader : Info;

  const Chip = ({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.chip,
        { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primaryLight : colors.surface },
      ]}
    >
      <Text style={{ color: active ? colors.primary : colors.textSecondary, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={["top", "left", "right"]}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={styles.back}>
          <ArrowLeft size={22} color={colors.textPrimary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Activity log</Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {CATEGORIES.map((c) => (
          <Chip key={c.value} label={c.label} active={category === c.value} onPress={() => setCategory(c.value)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {STATUSES.map((c) => (
          <Chip key={c.value} label={c.label} active={status === c.value} onPress={() => setStatus(c.value)} />
        ))}
      </ScrollView>

      {traceId ? (
        <View style={[styles.trace, { backgroundColor: colors.primaryLight }]}>
          <Text style={{ color: colors.textPrimary, flex: 1, fontSize: 13 }}>Showing every step of one send</Text>
          <Pressable accessibilityRole="button" onPress={() => setTraceId(null)} style={styles.traceButton}>
            <Text style={{ color: colors.primary, fontWeight: "700" }}>Show all</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
          Could not load the log: {error}
        </Text>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        contentContainerStyle={{ paddingBottom: 140 }}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={{ marginTop: 32 }} color={colors.primary} />
          ) : !error ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>Nothing logged for this filter yet.</Text>
          ) : null
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (cursor && !loading) void load(cursor);
        }}
        ListFooterComponent={loading && items.length > 0 ? <ActivityIndicator style={{ margin: 16 }} color={colors.primary} /> : null}
        renderItem={({ item }) => {
          const Icon = iconFor(item.status);
          const hasDetails = Boolean(item.details && typeof item.details === "object" && Object.keys(item.details as object).length > 0);
          const open = expanded.has(item.id);
          return (
            <View style={[styles.row, { borderBottomColor: colors.border }]}>
              <Icon size={18} color={tone(item.status)} accessibilityLabel={item.status} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: colors.textPrimary, fontSize: 14 }}>{item.message}</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                  {new Date(item.createdAt).toLocaleString()} · {item.category} · {item.action}
                </Text>
                <View style={{ flexDirection: "row", gap: 16 }}>
                  {item.correlationId && !traceId ? (
                    <Pressable accessibilityRole="button" onPress={() => setTraceId(item.correlationId)} style={styles.link}>
                      <Text style={{ color: colors.primary, fontSize: 13, fontWeight: "600" }}>All steps</Text>
                    </Pressable>
                  ) : null}
                  {hasDetails ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      onPress={() =>
                        setExpanded((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
                          return next;
                        })
                      }
                      style={styles.link}
                    >
                      <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: "600" }}>
                        {open ? "Hide details" : "Details"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {open ? (
                  <Text selectable style={[styles.details, { color: colors.textSecondary, backgroundColor: colors.surfaceHighlight }]}>
                    {JSON.stringify(item.details, null, 2)}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 18, fontWeight: "700" },
  chips: { paddingHorizontal: 12, paddingTop: 10, gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, justifyContent: "center" },
  trace: { flexDirection: "row", alignItems: "center", marginHorizontal: 12, marginTop: 10, paddingLeft: 12, borderRadius: 10 },
  traceButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center" },
  error: { marginHorizontal: 16, marginTop: 12, fontSize: 13 },
  empty: { textAlign: "center", marginTop: 40, fontSize: 13 },
  row: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  link: { minHeight: 36, justifyContent: "center" },
  details: { marginTop: 6, padding: 8, borderRadius: 8, fontSize: 11, fontFamily: "Courier" },
});
