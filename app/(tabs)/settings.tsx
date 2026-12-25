import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { ThemedSwitch } from "../../src/components/ThemedSwitch";
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";
import {
  User,
  Server,
  Mail,
  Bell,
  BellRing,
  LogOut,
  ChevronRight,
  SlidersHorizontal,
  ListFilter,
  FolderCog,
  Plane,
  ShieldCheck,
  Send,
  Smartphone,
  CheckCircle2,
  AlertCircle,
  Plus,
  Shield,
  X,
  Bug,
  Globe,
  Check,
  Download,
  Upload,
  FileJson,
  Trash2,
  AlertTriangle,
  Calendar as CalendarIcon,
  History,
} from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { COMMON_TIMEZONES, getDeviceTimezone } from "../../src/services/timezone";
import { sendTestErrorReport, testErrorReportEnabled } from "../../src/services/errorTracking";
import { useAuth } from "../../src/context/AuthContext";
import { useTheme } from "../../src/context/ThemeContext";
import { api } from "../../src/services/api";
import {
  registerForPushNotificationsAsync,
  unregisterDevicePushTokenAsync,
  showLocalSampleNotification,
} from "../../src/services/notifications";
import { getDeviceToken, setPushOptOut } from "../../src/services/storage";
import { MailAccount } from "../../src/types";
import { Button } from "../../src/components/Button";
import { Input } from "../../src/components/Input";
import { AddAccountModal } from "../../src/components/AddAccountModal";
import { Spacing, Typography } from "../../src/constants/theme";

export default function SettingsScreen() {
  const { user, serverUrl, logout, deleteAccount } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();

  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [togglingAccountId, setTogglingAccountId] = useState<string | null>(null);

  // Push Notifications state
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [registeringPush, setRegisteringPush] = useState(false);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [testPushStatus, setTestPushStatus] = useState<string | null>(null);
  const [testErrorId, setTestErrorId] = useState<string | null>(null);
  const [addAccountVisible, setAddAccountVisible] = useState(false);

  // Trusted Senders (remote image auto-loading, synced with the web app)
  const [trustedSenders, setTrustedSenders] = useState<
    { id: string; email: string }[]
  >([]);
  const [loadingTrustedSenders, setLoadingTrustedSenders] = useState(true);
  const [newSenderInput, setNewSenderInput] = useState("");
  const [addingSender, setAddingSender] = useState(false);
  const [trustedSenderError, setTrustedSenderError] = useState<string | null>(
    null,
  );

  // Timezone settings state
  const [timezoneMode, setTimezoneMode] = useState<"automatic" | "manual">("automatic");
  const [selectedTimezone, setSelectedTimezone] = useState<string>("UTC");
  const [deviceTimezone, setDeviceTimezone] = useState<string>(getDeviceTimezone());
  const [tzModalVisible, setTzModalVisible] = useState(false);
  const [tzSearch, setTzSearch] = useState("");
  const [savingTimezone, setSavingTimezone] = useState(false);

  // JSON Backup state
  const [isExportingAccounts, setIsExportingAccounts] = useState(false);
  const [isImportingAccounts, setIsImportingAccounts] = useState(false);

  // Account deletion state
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleExportAccountsJson = async () => {
    try {
      setIsExportingAccounts(true);
      const data = await api.accounts.exportJson();
      const jsonStr = JSON.stringify(data, null, 2);
      const filename = `omnimail-accounts-${new Date().toISOString().slice(0, 10)}.json`;
      const fileUri = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, jsonStr, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: "application/json",
          dialogTitle: "Export OmniMail Accounts",
          UTI: "public.json",
        });
      } else {
        Alert.alert("Export Succeeded", `Accounts exported to ${filename}`);
      }
    } catch (err: any) {
      Alert.alert("Export Failed", err.message || "Failed to export accounts");
    } finally {
      setIsExportingAccounts(false);
    }
  };

  const handleImportAccountsJson = async () => {
    try {
      const pickerResult = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/json", "*/*"],
        copyToCacheDirectory: true,
      });

      if (pickerResult.canceled || !pickerResult.assets || pickerResult.assets.length === 0) {
        return;
      }

      const fileAsset = pickerResult.assets[0];
      setIsImportingAccounts(true);
      const fileContent = await FileSystem.readAsStringAsync(fileAsset.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      let parsed: any;
      try {
        parsed = JSON.parse(fileContent);
      } catch (parseErr) {
        throw new Error("Invalid JSON file. Please ensure the file contains valid JSON.");
      }

      const res = await api.accounts.importJson(parsed);
      if (res.success && res.summary) {
        Alert.alert(
          "Import Successful",
          `Total accounts processed: ${res.summary.total}\n• New created: ${res.summary.created}\n• Existing updated: ${res.summary.updated}\n• Duplicates avoided: ${res.summary.duplicatesAvoided}${
            res.summary.errors.length > 0 ? `\n• Warnings: ${res.summary.errors.length}` : ""
          }`
        );
        loadAccounts();
      } else {
        throw new Error("Unexpected response from server during import");
      }
    } catch (err: any) {
      Alert.alert("Import Failed", err.message || "Failed to import accounts");
    } finally {
      setIsImportingAccounts(false);
    }
  };

  useEffect(() => {
    loadAccounts();
    checkPushStatus();
    loadTrustedSenders();
    loadTimezoneSettings();
  }, []);

  const loadTimezoneSettings = async () => {
    try {
      const res = await api.settings.timezone.get();
      if (res.timezoneMode === "manual" || res.timezoneMode === "automatic") {
        setTimezoneMode(res.timezoneMode);
      }
      if (res.timezone) {
        setSelectedTimezone(res.timezone);
      }
    } catch (err) {
      console.warn("Failed to load timezone settings:", err);
    }
  };

  const handleUpdateMode = async (mode: "automatic" | "manual") => {
    setTimezoneMode(mode);
    try {
      setSavingTimezone(true);
      await api.settings.timezone.update({
        timezoneMode: mode,
        timezone: selectedTimezone,
      });
    } catch (err: any) {
      Alert.alert("Error", err.message || "Failed to update timezone mode");
    } finally {
      setSavingTimezone(false);
    }
  };

  const handleSelectManualTimezone = async (tz: string) => {
    setSelectedTimezone(tz);
    setTimezoneMode("manual");
    setTzModalVisible(false);
    try {
      setSavingTimezone(true);
      await api.settings.timezone.update({
        timezoneMode: "manual",
        timezone: tz,
      });
      Alert.alert("Timezone Updated", `Timezone set to ${tz}. Synced across all devices.`);
    } catch (err: any) {
      Alert.alert("Error", err.message || "Failed to update timezone");
    } finally {
      setSavingTimezone(false);
    }
  };

  const loadTrustedSenders = async () => {
    try {
      setLoadingTrustedSenders(true);
      const res = await api.settings.trustedSenders.list();
      setTrustedSenders(res.senders || []);
    } catch (err) {
      console.warn("Failed to load trusted senders:", err);
    } finally {
      setLoadingTrustedSenders(false);
    }
  };

  const handleAddTrustedSender = async () => {
    const email = newSenderInput.trim();
    if (!email) return;
    setAddingSender(true);
    setTrustedSenderError(null);
    try {
      const res = await api.settings.trustedSenders.add(email);
      setTrustedSenders((prev) => [res.sender, ...prev]);
      setNewSenderInput("");
    } catch (err: any) {
      setTrustedSenderError(err.message || "Failed to add trusted sender");
    } finally {
      setAddingSender(false);
    }
  };

  const handleRemoveTrustedSender = async (email: string) => {
    try {
      await api.settings.trustedSenders.remove(email);
      setTrustedSenders((prev) => prev.filter((s) => s.email !== email));
    } catch (err) {
      console.warn("Failed to remove trusted sender:", err);
    }
  };

  const loadAccounts = async () => {
    try {
      setLoadingAccounts(true);
      const res = await api.accounts.list();
      setAccounts(res.accounts || []);
    } catch (err) {
      console.warn("Failed to load accounts in settings:", err);
    } finally {
      setLoadingAccounts(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadAccounts();
    }, []),
  );

  const handleToggleAccountSetting = async (
    acc: MailAccount,
    patch: { syncActive?: boolean; calendarSyncActive?: boolean },
  ) => {
    const previous = accounts;
    setTogglingAccountId(acc.id);
    setAccounts((prev) =>
      prev.map((item) => (item.id === acc.id ? { ...item, ...patch } : item)),
    );
    try {
      await api.accounts.update(acc.id, patch);
    } catch (err: any) {
      setAccounts(previous);
      Alert.alert("Error", err.message || "Failed to update account setting");
    } finally {
      setTogglingAccountId(null);
    }
  };

  const checkPushStatus = async () => {
    try {
      const storedToken = await getDeviceToken();
      if (storedToken) {
        setPushToken(storedToken);
        setPushEnabled(true);
      } else {
        const { status } = await Notifications.getPermissionsAsync();
        setPushEnabled(status === "granted");
      }
    } catch (err) {
      console.warn("Error checking push status:", err);
    }
  };

  const handleTogglePush = async (value: boolean) => {
    if (value) {
      try {
        setRegisteringPush(true);
        await setPushOptOut(false);
        const res = await registerForPushNotificationsAsync();
        if (res.granted && res.token) {
          setPushEnabled(true);
          setPushToken(res.token);
          Alert.alert(
            "Push Notifications Enabled",
            "This device has been registered to receive instant alerts when new mail arrives.",
          );
        } else {
          setPushEnabled(false);
          Alert.alert(
            "Permission Not Granted",
            res.error || "Could not register push token.",
          );
        }
      } catch (err: any) {
        setPushEnabled(false);
        Alert.alert("Error", err.message || "Failed to register notifications");
      } finally {
        setRegisteringPush(false);
      }
    } else {
      try {
        setRegisteringPush(true);
        await setPushOptOut(true);
        await unregisterDevicePushTokenAsync();
        setPushEnabled(false);
        setPushToken(null);
        Alert.alert(
          "Push Notifications Disabled",
          "Device unregistered successfully.",
        );
      } catch (err: any) {
        Alert.alert("Error", err.message || "Failed to unregister");
      } finally {
        setRegisteringPush(false);
      }
    }
  };

  const handleSendTestPush = async () => {
    try {
      setSendingTestPush(true);
      setTestPushStatus(null);

      const sent = await api.devices
        .testPush()
        .then((res) => res.result?.sent ?? 0)
        .catch(() => 0);
      if (sent > 0) {
        setTestPushStatus(`Sent from the server to ${sent} device${sent === 1 ? "" : "s"}.`);
      } else {
        await showLocalSampleNotification();
        setTestPushStatus(
          "The server could not reach a device, so this phone showed a local sample. Check that notifications are on.",
        );
      }
    } catch (err: any) {
      setTestPushStatus(`Error: ${err.message}`);
    } finally {
      setSendingTestPush(false);
    }
  };

  const handleLogout = () => {
    Alert.alert("Sign Out", "Are you sure you want to sign out of OmniMail?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: () => logout(),
      },
    ]);
  };

  const openDeleteModal = () => {
    setDeleteConfirmText("");
    setDeleteError(null);
    setDeleteModalVisible(true);
  };

  const closeDeleteModal = () => {
    if (deletingAccount) return;
    setDeleteModalVisible(false);
    setDeleteConfirmText("");
    setDeleteError(null);
  };

  const handleConfirmDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE") {
      setDeleteError("Please type DELETE to confirm.");
      return;
    }

    try {
      setDeletingAccount(true);
      setDeleteError(null);
      await deleteAccount();
      setDeleteModalVisible(false);
      setDeleteConfirmText("");
      Alert.alert(
        "Account Deleted",
        "Your OmniMail account and all associated data have been permanently deleted.",
      );
    } catch (err: any) {
      setDeleteError(
        err?.message || "Failed to delete account. Please try again.",
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  const maskToken = (token: string) => {
    if (token.length <= 16) return token;
    return `${token.substring(0, 8)}••••••••${token.substring(token.length - 8)}`;
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={["top", "left", "right"]}
    >
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Text style={[styles.screenTitle, { color: colors.textPrimary }]}>
          Settings
        </Text>
      </View>

      <ScrollView style={styles.scrollArea}>

        {/* Preferences: appearance, swipes, reading, writing, signatures, templates */}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open preferences"
          onPress={() => router.push("/preferences" as any)}
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border, minHeight: 44 },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <SlidersHorizontal size={20} color={colors.primary} style={{ marginRight: 8 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Preferences
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                  Theme, swipe actions, undo send, signatures and templates.
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open rules and blocked senders"
          onPress={() => router.push("/filters" as any)}
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border, minHeight: 44 },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <ListFilter size={20} color={colors.primary} style={{ marginRight: 8 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Rules and blocked senders
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                  Sort new mail by itself and keep senders out.
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open folders"
          onPress={() => router.push("/folders" as any)}
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border, minHeight: 44 },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <FolderCog size={20} color={colors.primary} style={{ marginRight: 8 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Folders
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                  Make, rename and delete your own folders.
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open vacation reply"
          onPress={() => router.push("/vacation" as any)}
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border, minHeight: 44 },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <Plane size={20} color={colors.primary} style={{ marginRight: 8 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Vacation reply
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                  Answer by itself while you are away.
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>
        {/* Profile Card */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.profileRow}>
            <View
              style={[
                styles.avatarCircle,
                { backgroundColor: colors.primaryLight },
              ]}
            >
              <Text style={[styles.avatarText, { color: colors.primary }]}>
                {(user?.name || user?.email || "U").charAt(0).toUpperCase()}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.profileName, { color: colors.textPrimary }]}>
                {user?.name || "OmniMail User"}
              </Text>
              <Text
                style={[styles.profileEmail, { color: colors.textSecondary }]}
              >
                {user?.email || "No email available"}
              </Text>
            </View>
          </View>
        </View>

        {/* Server Information */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Server Connection
          </Text>

          <View style={styles.infoRow}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Server
                size={18}
                color={colors.textSecondary}
                style={{ marginRight: 10 }}
              />
              <View>
                <Text
                  style={[styles.infoLabel, { color: colors.textSecondary }]}
                >
                  Server URL
                </Text>
                <Text style={[styles.infoValue, { color: colors.textPrimary }]}>
                  {serverUrl}
                </Text>
              </View>
            </View>
            <View style={styles.statusPill}>
              <View
                style={[styles.statusDot, { backgroundColor: colors.success }]}
              />
              <Text style={[styles.statusText, { color: colors.success }]}>
                Connected
              </Text>
            </View>
          </View>
        </View>

        {/* Connected Mail Accounts */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <Text
              style={[
                styles.sectionTitle,
                { color: colors.textPrimary, marginBottom: 0 },
              ]}
            >
              Connected Accounts ({accounts.length})
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setAddAccountVisible(true)}
              style={[
                styles.addAccountHeaderBtn,
                { backgroundColor: colors.primaryLight },
              ]}
            >
              <Plus
                size={14}
                color={colors.primary}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.addAccountHeaderBtnText,
                  { color: colors.primary },
                ]}
              >
                Add
              </Text>
            </TouchableOpacity>
          </View>

          {/* JSON Export / Import Action Row */}
          <View style={styles.jsonActionRow}>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleExportAccountsJson}
              disabled={isExportingAccounts || accounts.length === 0}
              style={[
                styles.jsonActionBtn,
                {
                  backgroundColor: colors.surfaceHighlight,
                  borderColor: colors.border,
                  opacity: isExportingAccounts || accounts.length === 0 ? 0.5 : 1,
                },
              ]}
            >
              {isExportingAccounts ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 6 }} />
              ) : (
                <Download size={13} color={colors.textSecondary} style={{ marginRight: 6 }} />
              )}
              <Text style={[styles.jsonActionBtnText, { color: colors.textPrimary }]}>
                Export JSON
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleImportAccountsJson}
              disabled={isImportingAccounts}
              style={[
                styles.jsonActionBtn,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary,
                  opacity: isImportingAccounts ? 0.5 : 1,
                },
              ]}
            >
              {isImportingAccounts ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 6 }} />
              ) : (
                <Upload size={13} color={colors.primary} style={{ marginRight: 6 }} />
              )}
              <Text style={[styles.jsonActionBtnText, { color: colors.primary }]}>
                Import JSON
              </Text>
            </TouchableOpacity>
          </View>

          {loadingAccounts ? (
            <ActivityIndicator
              size="small"
              color={colors.primary}
              style={{ marginVertical: 12 }}
            />
          ) : accounts.length === 0 ? (
            <View style={styles.emptyAccountContainer}>
              <Text
                style={[styles.emptyAccountText, { color: colors.textMuted }]}
              >
                No email accounts connected yet.
              </Text>
              <Button
                title="Add Mail Account"
                onPress={() => setAddAccountVisible(true)}
                size="sm"
                icon={<Plus size={14} color="#FFFFFF" />}
                style={{ marginTop: 8 }}
              />
            </View>
          ) : (
            accounts.map((acc, index) => {
              const isAccountActive = acc.syncActive !== false;
              const isCalendarActive = acc.calendarSyncActive !== false;
              const isToggling = togglingAccountId === acc.id;

              return (
                <View
                  key={acc.id}
                  style={[
                    styles.accountCard,
                    !isAccountActive && styles.accountCardDisabled,
                    index > 0 && {
                      borderTopColor: colors.borderSubtle,
                      borderTopWidth: 1,
                    },
                  ]}
                >
                  <View style={styles.accountRow}>
                    <Mail
                      size={18}
                      color={isAccountActive ? colors.primary : colors.textMuted}
                      style={{ marginRight: 10 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[styles.accountLabel, { color: colors.textPrimary }]}
                      >
                        {acc.label}
                      </Text>
                      <Text
                        style={[
                          styles.accountEmail,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {acc.emailAddress}
                      </Text>
                    </View>
                    <View style={styles.syncStatusBadge}>
                      <Text
                        style={[
                          styles.syncStatusText,
                          {
                            color: !isAccountActive
                              ? colors.textMuted
                              : acc.syncStatus === "syncing"
                                ? colors.primary
                                : colors.success,
                          },
                        ]}
                      >
                        {!isAccountActive
                          ? "Disabled"
                          : acc.syncStatus === "syncing"
                            ? "Syncing..."
                            : "Active"}
                      </Text>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.accountToggleList,
                      { borderTopColor: colors.borderSubtle },
                    ]}
                  >
                    <View style={styles.accountToggleRow}>
                      <View style={styles.accountToggleLabelWrap}>
                        <Text
                          style={[
                            styles.accountToggleTitle,
                            { color: colors.textPrimary },
                          ]}
                        >
                          Account Enabled
                        </Text>
                        <Text
                          style={[
                            styles.accountToggleHint,
                            { color: colors.textMuted },
                          ]}
                        >
                          Fetch emails and calendar for this account
                        </Text>
                      </View>
                      <ThemedSwitch label={`Fetch mail for ${acc.emailAddress}`}
                        value={isAccountActive}
                        disabled={isToggling}
                        onChange={(val) =>
                          handleToggleAccountSetting(acc, { syncActive: val })
                        }
                      />
                    </View>

                    <View
                      style={[
                        styles.accountToggleRow,
                        !isAccountActive && { opacity: 0.5 },
                      ]}
                    >
                      <View style={styles.accountToggleLabelWrap}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                          <CalendarIcon
                            size={13}
                            color={
                              isAccountActive && isCalendarActive
                                ? colors.success
                                : colors.textMuted
                            }
                          />
                          <Text
                            style={[
                              styles.accountToggleTitle,
                              { color: colors.textPrimary },
                            ]}
                          >
                            Calendar Sync
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.accountToggleHint,
                            { color: colors.textMuted },
                          ]}
                        >
                          Include calendar events from this account
                        </Text>
                      </View>
                      <ThemedSwitch label={`Calendar sync for ${acc.emailAddress}`}
                        value={isCalendarActive}
                        disabled={isToggling || !isAccountActive}
                        onChange={(val) =>
                          handleToggleAccountSetting(acc, {
                            calendarSyncActive: val,
                          })
                        }
                      />
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* Device Push Notifications */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <BellRing
                size={20}
                color={colors.primary}
                style={{ marginRight: 8 }}
              />
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginBottom: 0 },
                ]}
              >
                Push Notifications
              </Text>
            </View>
            {registeringPush ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <ThemedSwitch label="Push notifications"
                value={pushEnabled}
                onChange={handleTogglePush}
              />
            )}
          </View>

          <Text
            style={[styles.sectionSubtitle, { color: colors.textSecondary }]}
          >
            Receive instant push alerts whenever a new email arrives in any of
            your mail accounts.
          </Text>

          {pushToken ? (
            <View
              style={[
                styles.tokenBox,
                { backgroundColor: colors.surfaceHighlight },
              ]}
            >
              <Smartphone
                size={16}
                color={colors.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                numberOfLines={1}
                style={[styles.tokenText, { color: colors.textMuted }]}
              >
                Token: {maskToken(pushToken)}
              </Text>
            </View>
          ) : null}

          <View style={{ marginTop: Spacing.md }}>
            <Button
              title="Send Test Push Notification"
              onPress={handleSendTestPush}
              loading={sendingTestPush}
              variant="outline"
              size="sm"
              icon={<Send size={15} color={colors.primary} />}
            />
            {testPushStatus && (
              <Text
                style={[
                  styles.testPushStatusText,
                  {
                    color: testPushStatus.startsWith("Error")
                      ? colors.danger
                      : colors.success,
                  },
                ]}
              >
                {testPushStatus}
              </Text>
            )}
          </View>
        </View>

        {/* Diagnostics: only in dev builds that report errors */}
        {testErrorReportEnabled && (
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.sectionHeaderRow}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Bug size={20} color={colors.textSecondary} style={{ marginRight: 8 }} />
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Diagnostics
                </Text>
              </View>
            </View>
            <Text style={[styles.trustedSendersHint, { color: colors.textMuted }]}>
              Crash reports go to Altix ErrorTrack without your identity, IP address or email
              content. Send a test report to check that they arrive.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setTestErrorId(sendTestErrorReport() ?? null)}
              style={[styles.trustedSenderAddButton, { backgroundColor: colors.primaryDark, alignSelf: "flex-start", width: "auto", minHeight: 46, paddingHorizontal: 16 }]}
            >
              <Text style={{ color: "#FFFFFF", fontWeight: "600" }}>Send test error report</Text>
            </TouchableOpacity>
            {testErrorId && (
              <Text selectable style={[styles.trustedSendersHint, { color: colors.textMuted, marginTop: 8 }]}>
                Sent — event {testErrorId}
              </Text>
            )}
          </View>
        )}

        {/* Activity log: every send (each step), sync and mailbox change */}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open activity log"
          onPress={() => router.push("/activity" as any)}
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border, minHeight: 44 },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <History size={20} color={colors.textSecondary} style={{ marginRight: 8 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Activity log
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                  Check whether a message was sent and saved to Sent, plus syncs and errors.
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {/* Trusted Senders (remote image privacy) */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Shield
                size={20}
                color={colors.textSecondary}
                style={{ marginRight: 8 }}
              />
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginBottom: 0 },
                ]}
              >
                Trusted Senders ({trustedSenders.length})
              </Text>
            </View>
          </View>
          <Text
            style={[styles.trustedSendersHint, { color: colors.textMuted }]}
          >
            External images in emails are blocked by default to prevent senders
            from tracking you. Senders and domains listed here will have their
            images load automatically. Synced with the web app.
          </Text>

          <View style={styles.trustedSenderAddRow}>
            <View style={{ flex: 1 }}>
              <Input
                placeholder="e.g. notifications@github.com or @company.com"
                value={newSenderInput}
                onChangeText={setNewSenderInput}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Add trusted sender"
              onPress={handleAddTrustedSender}
              disabled={addingSender || !newSenderInput.trim()}
              style={[
                styles.trustedSenderAddButton,
                {
                  backgroundColor: colors.primaryDark,
                  opacity: addingSender || !newSenderInput.trim() ? 0.5 : 1,
                },
              ]}
            >
              {addingSender ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Plus size={18} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>
          {trustedSenderError && (
            <Text style={[styles.trustedSenderError, { color: colors.danger }]}>
              {trustedSenderError}
            </Text>
          )}

          {loadingTrustedSenders ? (
            <ActivityIndicator
              size="small"
              color={colors.primary}
              style={{ marginTop: 12 }}
            />
          ) : trustedSenders.length === 0 ? (
            <Text
              style={[styles.trustedSendersEmpty, { color: colors.textMuted }]}
            >
              No trusted senders yet.
            </Text>
          ) : (
            <View style={styles.trustedSendersList}>
              {trustedSenders.map((sender) => (
                <View
                  key={sender.id}
                  style={[
                    styles.trustedSenderRow,
                    { borderColor: colors.border },
                  ]}
                >
                  <Text
                    style={[
                      styles.trustedSenderEmail,
                      { color: colors.textPrimary },
                    ]}
                    numberOfLines={1}
                  >
                    {sender.email}
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${sender.email}`}
                    onPress={() => handleRemoveTrustedSender(sender.email)}
                    hitSlop={8}
                  >
                    <X size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Timezone Settings */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Globe
                size={20}
                color={colors.primary}
                style={{ marginRight: 8 }}
              />
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginBottom: 0 },
                ]}
              >
                Timezone Settings
              </Text>
            </View>
            {savingTimezone && (
              <ActivityIndicator size="small" color={colors.primary} />
            )}
          </View>
          <Text
            style={[styles.trustedSendersHint, { color: colors.textMuted }]}
          >
            Configure your timezone for scheduled sending and calendar events. Synced across all devices and webmail.
          </Text>

          {/* Automatic Option */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => handleUpdateMode("automatic")}
            style={[
              styles.tzOptionRow,
              {
                borderColor: timezoneMode === "automatic" ? colors.primary : colors.border,
                backgroundColor: timezoneMode === "automatic" ? (colors.primaryLight || "#EFF6FF") : colors.surface,
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={[styles.tzOptionTitle, { color: colors.textPrimary }]}>
                  Automatic (Device Location)
                </Text>
                {timezoneMode === "automatic" && (
                  <Check size={18} color={colors.primary} />
                )}
              </View>
              <Text style={[styles.tzOptionSubtitle, { color: colors.textSecondary }]}>
                Current: {deviceTimezone}
              </Text>
            </View>
          </TouchableOpacity>

          {/* Manual Option */}
          <TouchableOpacity
            accessibilityRole="button"
            // iOS reads the row as one item, which hides the button inside.
            accessibilityActions={timezoneMode === "manual" ? [{ name: "change", label: "Change timezone" }] : []}
            onAccessibilityAction={() => setTzModalVisible(true)}
            onPress={() => handleUpdateMode("manual")}
            style={[
              styles.tzOptionRow,
              {
                borderColor: timezoneMode === "manual" ? colors.primary : colors.border,
                backgroundColor: timezoneMode === "manual" ? (colors.primaryLight || "#EFF6FF") : colors.surface,
                marginTop: 10,
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={[styles.tzOptionTitle, { color: colors.textPrimary }]}>
                  Manual (Fixed Timezone)
                </Text>
                {timezoneMode === "manual" && (
                  <Check size={18} color={colors.primary} />
                )}
              </View>
              <Text style={[styles.tzOptionSubtitle, { color: colors.textSecondary }]}>
                Fixed: {selectedTimezone}
              </Text>

              {timezoneMode === "manual" && (
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setTzModalVisible(true)}
                  style={[styles.changeTzButton, { backgroundColor: colors.surfaceHighlight }]}
                >
                  <Text style={[styles.changeTzButtonText, { color: colors.primary }]}>
                    Change Timezone...
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* Logout & Danger Zone */}
        <View style={styles.logoutWrapper}>
          <Button
            title="Sign Out"
            onPress={handleLogout}
            variant="outline"
            size="lg"
            icon={<LogOut size={18} color={colors.primary} />}
          />
        </View>

        <View
          style={[
            styles.sectionCard,
            styles.dangerCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.danger,
              marginBottom: Spacing.xxxl,
            },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <AlertTriangle
                size={20}
                color={colors.danger}
                style={{ marginRight: 8 }}
              />
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.danger, marginBottom: 0 },
                ]}
              >
                Delete Account
              </Text>
            </View>
          </View>
          <Text
            style={[styles.sectionSubtitle, { color: colors.textSecondary }]}
          >
            Permanently delete your OmniMail account and all synced mail configs,
            messages, calendars, trusted senders, and push tokens. This cannot be
            undone.
          </Text>
          <TouchableOpacity
            testID="delete-account-button"
            accessibilityRole="button"
            accessibilityLabel="Delete Account"
            onPress={openDeleteModal}
            style={[
              styles.deleteAccountButton,
              { backgroundColor: colors.danger },
            ]}
          >
            <Trash2 size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.deleteAccountButtonText}>Delete Account</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Add Account Modal */}
      <AddAccountModal
        visible={addAccountVisible}
        onClose={() => setAddAccountVisible(false)}
        onAccountAdded={() => {
          loadAccounts();
        }}
      />

      {/* Timezone Selection Modal */}
      <Modal
        visible={tzModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setTzModalVisible(false)}
      >
        <SafeAreaView style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Select Timezone
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => setTzModalVisible(false)}
                hitSlop={8}
              >
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Input
              placeholder="Search timezones (e.g. New York, Berlin)..."
              value={tzSearch}
              onChangeText={setTzSearch}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <ScrollView style={{ maxHeight: 350, marginTop: 10 }}>
              {COMMON_TIMEZONES.filter((tz) =>
                tz.toLowerCase().includes(tzSearch.toLowerCase())
              ).map((tz) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={tz}
                  onPress={() => handleSelectManualTimezone(tz)}
                  style={[
                    styles.tzItemRow,
                    {
                      backgroundColor:
                        selectedTimezone === tz
                          ? (colors.primaryLight || "#EFF6FF")
                          : "transparent",
                      borderBottomColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tzItemText,
                      {
                        color:
                          selectedTimezone === tz
                            ? colors.primary
                            : colors.textPrimary,
                        fontWeight:
                          selectedTimezone === tz ? "700" : "400",
                      },
                    ]}
                  >
                    {tz}
                  </Text>
                  {selectedTimezone === tz && (
                    <Check size={16} color={colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>

      {/* Delete Account Confirmation Modal */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeDeleteModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.deleteModalBackdrop}
        >
          <View
            style={[
              styles.deleteModalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <AlertTriangle
                  size={20}
                  color={colors.danger}
                  style={{ marginRight: 8 }}
                />
                <Text style={[styles.modalTitle, { color: colors.danger }]}>
                  Delete Account Permanently
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={closeDeleteModal}
                disabled={deletingAccount}
                hitSlop={8}
              >
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.deleteModalBody, { color: colors.textSecondary }]}>
              This will permanently delete your OmniMail account
              {user?.email ? ` (${user.email})` : ""} along with all connected
              mailbox settings, synced messages, calendars, trusted senders,
              scheduled emails, and device push tokens. This action cannot be
              undone. Your external email providers (Gmail, Fastmail, iCloud) are
              not affected.
            </Text>

            <Input
              testID="delete-account-confirm-input"
              label="Type DELETE to confirm"
              placeholder="DELETE"
              value={deleteConfirmText}
              onChangeText={(text) => {
                setDeleteConfirmText(text);
                if (deleteError) setDeleteError(null);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              error={deleteError}
            />

            <View style={styles.deleteModalActions}>
              <Button
                title="Cancel"
                onPress={closeDeleteModal}
                variant="outline"
                disabled={deletingAccount}
                style={{ flex: 1 }}
              />
              <TouchableOpacity
                testID="confirm-delete-account-button"
                accessibilityRole="button"
                accessibilityLabel="Permanently Delete Account"
                disabled={
                  deletingAccount ||
                  deleteConfirmText.trim().toUpperCase() !== "DELETE"
                }
                onPress={handleConfirmDeleteAccount}
                style={[
                  styles.deleteAccountConfirmBtn,
                  {
                    backgroundColor:
                      deletingAccount ||
                      deleteConfirmText.trim().toUpperCase() !== "DELETE"
                        ? colors.border
                        : colors.danger,
                  },
                ]}
              >
                {deletingAccount ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Trash2 size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text
                      style={[
                        styles.deleteAccountConfirmBtnText,
                        {
                          color:
                            deleteConfirmText.trim().toUpperCase() !== "DELETE"
                              ? colors.textMuted
                              : "#FFFFFF",
                        },
                      ]}
                    >
                      Permanently Delete Account
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  screenTitle: {
    fontSize: Typography.sizes.xl,
    fontWeight: Typography.weights.bold,
  },
  scrollArea: {
    flex: 1,
    padding: Spacing.lg,
  },
  sectionCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: Spacing.lg,
    marginBottom: Spacing.lg,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    marginRight: Spacing.md,
  },
  avatarText: {
    fontSize: Typography.sizes.lg,
    fontWeight: Typography.weights.bold,
  },
  profileName: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.semibold,
  },
  profileEmail: {
    fontSize: Typography.sizes.sm,
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.semibold,
    marginBottom: Spacing.md,
  },
  sectionSubtitle: {
    fontSize: Typography.sizes.xs,
    lineHeight: 18,
    marginTop: 6,
    marginBottom: Spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  infoLabel: {
    fontSize: Typography.sizes.xs,
  },
  infoValue: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.medium,
    marginTop: 2,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginRight: 6,
  },
  statusText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  addAccountHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  addAccountHeaderBtnText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  jsonActionRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  jsonActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  jsonActionBtnText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  emptyAccountContainer: {
    paddingVertical: 12,
    alignItems: "center",
  },
  emptyAccountText: {
    fontSize: Typography.sizes.xs,
  },
  accountCard: {
    paddingVertical: 10,
  },
  accountCardDisabled: {
    opacity: 0.72,
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  accountToggleList: {
    marginTop: 10,
    paddingTop: 8,
    paddingLeft: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  accountToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  accountToggleLabelWrap: {
    flex: 1,
  },
  accountToggleTitle: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  accountToggleHint: {
    fontSize: 11,
    marginTop: 1,
  },
  accountLabel: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.medium,
  },
  accountEmail: {
    fontSize: Typography.sizes.xs,
    marginTop: 1,
  },
  syncStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  syncStatusText: {
    fontSize: 11,
  },
  tokenBox: {
    flexDirection: "row",
    alignItems: "center",
    padding: Spacing.sm,
    borderRadius: 8,
    marginTop: 4,
  },
  tokenText: {
    fontSize: 11,
  },
  testPushStatusText: {
    fontSize: Typography.sizes.xs,
    marginTop: 6,
    textAlign: "center",
  },
  logoutWrapper: {
    marginTop: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  dangerCard: {
    borderWidth: 1.5,
  },
  deleteAccountButton: {
    marginTop: Spacing.sm,
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  deleteAccountButtonText: {
    color: "#FFFFFF",
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.semibold,
  },
  deleteModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: Spacing.lg,
  },
  deleteModalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: Spacing.lg,
  },
  deleteModalBody: {
    fontSize: Typography.sizes.sm,
    lineHeight: 20,
    marginBottom: Spacing.md,
  },
  deleteModalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: Spacing.sm,
  },
  deleteAccountConfirmBtn: {
    flex: 1.4,
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  deleteAccountConfirmBtnText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
    textAlign: "center",
  },
  trustedSendersHint: {
    fontSize: Typography.sizes.xs,
    lineHeight: 16,
    marginTop: 4,
    marginBottom: 12,
  },
  trustedSenderAddRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  trustedSenderAddButton: {
    width: 46,
    height: 46,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  trustedSenderError: {
    fontSize: Typography.sizes.xs,
    marginTop: 6,
  },
  trustedSendersEmpty: {
    fontSize: Typography.sizes.xs,
    marginTop: 12,
    textAlign: "center",
  },
  trustedSendersList: {
    marginTop: 12,
    gap: 8,
  },
  trustedSenderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  trustedSenderEmail: {
    flex: 1,
    fontSize: Typography.sizes.sm,
  },
  tzOptionRow: {
    padding: Spacing.md,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  tzOptionTitle: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  tzOptionSubtitle: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
  changeTzButton: {
    marginTop: 8,
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  changeTzButtonText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: Spacing.lg,
    maxHeight: "85%",
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.md,
  },
  modalTitle: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.bold,
  },
  tzItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
  },
  tzItemText: {
    fontSize: Typography.sizes.sm,
  },
});
