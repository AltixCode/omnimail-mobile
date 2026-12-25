import React, { useEffect, useRef, useSyncExternalStore } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, AccessibilityInfo } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CheckCircle2, XCircle, Info, AlertTriangle, X } from "lucide-react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { toastStore, type Toast } from "../services/feedback";

/**
 * Bottom-of-screen toasts for every action's outcome. Errors stay until
 * dismissed and carry Retry; screen readers hear each new toast.
 */
// Tab bar (60) + compose button offset (24) and height (56), plus a gap: a toast
// must never cover the button.
const ABOVE_COMPOSE_BUTTON = 148;

export function Toaster() {
  const toasts = useSyncExternalStore(toastStore.subscribe, toastStore.get, toastStore.get);
  const insets = useSafeAreaInsets();
  const { isAuthenticated } = useAuth();
  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + (isAuthenticated ? ABOVE_COMPOSE_BUTTON : 16) }]}>
      {toasts.map((t) => (
        <ToastRow key={t.id} toast={t} />
      ))}
    </View>
  );
}

function ToastRow({ toast }: { toast: Toast }) {
  const { colors, isDark } = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;
  const lastAnnounced = useRef("");

  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
  }, [opacity]);

  useEffect(() => {
    const text = [toast.title, toast.description].filter(Boolean).join(". ");
    if (text !== lastAnnounced.current) {
      lastAnnounced.current = text;
      AccessibilityInfo.announceForAccessibility(text);
    }
  }, [toast.title, toast.description]);

  const tone =
    toast.kind === "error"
      ? colors.danger
      : toast.kind === "success"
        ? colors.success
        : toast.kind === "warning"
          ? colors.warning
          : colors.primary;

  const Icon =
    toast.kind === "error" ? XCircle : toast.kind === "success" ? CheckCircle2 : toast.kind === "warning" ? AlertTriangle : Info;

  return (
    <Animated.View
      accessibilityRole={toast.kind === "error" ? "alert" : "summary"}
      accessibilityLiveRegion={toast.kind === "error" ? "assertive" : "polite"}
      style={[
        styles.toast,
        {
          opacity,
          backgroundColor: colors.surfaceElevated,
          borderColor: colors.border,
          borderLeftColor: tone,
          shadowOpacity: isDark ? 0.5 : 0.15,
        },
      ]}
    >
      <View style={styles.icon}>
        {toast.kind === "loading" ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Icon size={20} color={tone} />
        )}
      </View>
      <View style={styles.body}>
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
          {toast.title}
        </Text>
        {toast.description ? (
          <Text style={[styles.description, { color: colors.textSecondary }]} numberOfLines={4}>
            {toast.description}
          </Text>
        ) : null}
      </View>
      {toast.action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${toast.action.label}: ${toast.title}`}
          onPress={toast.action.onPress}
          style={({ pressed }) => [styles.action, { backgroundColor: colors.primaryDark, opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={styles.actionText}>{toast.action.label}</Text>
        </Pressable>
      ) : null}
      {toast.kind !== "loading" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          hitSlop={8}
          onPress={() => toastStore.dismiss(toast.id)}
          style={styles.close}
        >
          <X size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: 12,
    right: 12,
    gap: 8,
    zIndex: 1000,
    elevation: 1000,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: 4,
    shadowColor: "#000",
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  icon: { width: 22, alignItems: "center" },
  body: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, fontWeight: "600" },
  description: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  action: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  actionText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  close: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
});
