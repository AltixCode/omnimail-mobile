import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  TouchableOpacity,
  ActivityIndicator,
  TextInput,
  Modal,
  ScrollView,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, useFocusEffect } from "expo-router";
import {
  Search,
  Filter,
  Check,
  RotateCw,
  Edit,
  Inbox,
  Star,
  Send,
  Archive,
  Trash2,
  X,
  SlidersHorizontal,
  ChevronDown,
  Mail,
  Plus,
  ListChecks,
  MailOpen,
  ShieldAlert,
  FolderInput,
  Folder as FolderIcon,
  Clock,
  FileText,
  AlarmClock,
  CheckCheck,
} from "lucide-react-native";
import { useAuth } from "../../src/context/AuthContext";
import { useTheme } from "../../src/context/ThemeContext";
import { api } from "../../src/services/api";
import { runAction } from "../../src/services/feedback";
import { addStoredContacts } from "../../src/services/storage";
import {
  appendPage,
  createLatestOnly,
  mergeRefreshedPage,
  restoreItem,
  syncInBackground,
} from "../../src/services/inbox";
import { MessageListItem, MailAccount, Folder } from "../../src/types";
import {
  SwipeableMessageRow,
  RowActions,
} from "../../src/components/SwipeableMessageRow";
import { EmptyState } from "../../src/components/EmptyState";
import { ActionSheet, Sheet, snoozeSheet } from "../../src/components/ActionSheet";
import { usePreferences } from "../../src/context/PreferencesContext";
import type { SwipeSpec } from "../../src/services/swipe";
import { AddAccountModal } from "../../src/components/AddAccountModal";
import { MoveFolderModal } from "../../src/components/MoveFolderModal";
import { Spacing, Typography } from "../../src/constants/theme";
import { folderTitle, ownFolders } from "../../src/services/folders";
import { onMailRestored, undoFiling } from "../../src/services/filing";
import type { FilingAction } from "../../src/services/undo";

const PAGE_SIZE = 30;

const FOLDERS = [
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "starred", label: "Starred", icon: Star },
  { id: "snoozed", label: "Snoozed", icon: AlarmClock },
  { id: "sent", label: "Sent", icon: Send },
  { id: "drafts", label: "Drafts", icon: FileText },
  { id: "scheduled", label: "Scheduled", icon: Clock },
  { id: "archive", label: "Archive", icon: Archive },
  { id: "spam", label: "Spam", icon: ShieldAlert },
  { id: "trash", label: "Trash", icon: Trash2 },
  { id: "all", label: "All Mail", icon: SlidersHorizontal },
];

export default function InboxScreen() {
  const router = useRouter();
  const { isAuthenticated, user } = useAuth();
  const { colors } = useTheme();
  const { preferences } = usePreferences();

  // State
  const [messages, setMessages] = useState<MessageListItem[]>([]);
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  // "Add your first account" is only true once the list has really loaded.
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    null,
  );
  const [selectedView, setSelectedView] = useState<string>("inbox");
  /** One of the person's own folders, open in place of a view. */
  const [ownFolder, setOwnFolder] = useState<{ id: string; title: string } | null>(null);
  const [folderAccounts, setFolderAccounts] = useState<Awaited<ReturnType<typeof api.folders.list>>["accounts"]>([]);
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [debouncedQuery, setDebouncedQuery] = useState<string>("");

  const [page, setPage] = useState<number>(1);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);

  // Filter Modals
  const [accountModalVisible, setAccountModalVisible] = useState(false);
  const [folderModalVisible, setFolderModalVisible] = useState(false);
  const [addAccountModalVisible, setAddAccountModalVisible] = useState(false);
  const [moveModalVisible, setMoveModalVisible] = useState(false);
  const [targetMessageIdsForMove, setTargetMessageIdsForMove] = useState<
    string[]
  >([]);

  // Batch selection
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchLoading, setBatchLoading] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);

  // Search debounce
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleSearchChange = (text: string) => {
    setSearchQuery(text);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      setDebouncedQuery(text.trim());
    }, 400);
  };

  // Fetch accounts on mount
  useEffect(() => {
    if (isAuthenticated) {
      loadAccounts();
    }
  }, [isAuthenticated]);

  const loadAccounts = useCallback(async () => {
    try {
      const res = await api.accounts.list();
      const activeAccounts = (res.accounts || []).filter(
        (a) => a.syncActive !== false,
      );
      setAccounts(activeAccounts);
      setAccountsLoaded(true);
      setSelectedAccountId((prev) =>
        prev && !activeAccounts.some((a) => a.id === prev) ? null : prev,
      );
    } catch (err) {
      console.warn("Failed to load accounts:", err);
    }
  }, []);

  // Fetch messages whenever filters change. "quiet" updates the list in place
  // (focus, refresh, after a sync) and keeps already loaded pages.
  const latestRequest = useRef(createLatestOnly()).current;
  const loadingMoreRef = useRef(false);

  const fetchMessages = useCallback(
    async (pageToFetch: number, quiet: boolean = false) => {
      const isMore = pageToFetch > 1;
      if (isMore && loadingMoreRef.current) return;
      const isCurrent = latestRequest();
      try {
        if (isMore) {
          loadingMoreRef.current = true;
          setLoadingMore(true);
        } else if (!quiet) {
          setLoadingInitial(true);
        }
        setError(null);

        const res = await api.messages.list({
          page: pageToFetch,
          limit: PAGE_SIZE,
          view: ownFolder ? "all" : selectedView,
          folderId: ownFolder?.id,
          accountId: selectedAccountId || undefined,
          unreadOnly: unreadOnly || undefined,
          query: debouncedQuery || undefined,
        });
        // A newer request (other folder, search or filter) has taken over.
        if (!isCurrent()) return;

        if (isMore) {
          setMessages((prev) => appendPage(prev, res.messages));
          setPage(pageToFetch);
        } else if (quiet) {
          setMessages((prev) => mergeRefreshedPage(prev, res.messages, PAGE_SIZE));
        } else {
          setMessages(res.messages);
          setPage(1);
        }

        if (res.messages && res.messages.length > 0) {
          const extracted: Array<{ address: string; name?: string | null }> = [];
          for (const msg of res.messages) {
            if (msg.fromAddress) {
              extracted.push({ address: msg.fromAddress, name: msg.fromName });
            }
            if (msg.toAddresses) {
              try {
                const parsed = JSON.parse(msg.toAddresses);
                if (Array.isArray(parsed)) {
                  for (const p of parsed) {
                    if (typeof p === "string") extracted.push({ address: p });
                    else if (p && p.address) extracted.push({ address: p.address, name: p.name });
                  }
                }
              } catch {
                for (const part of msg.toAddresses.split(/[,;]/)) {
                  extracted.push({ address: part.trim() });
                }
              }
            }
          }
          if (extracted.length > 0) {
            addStoredContacts(extracted).catch(() => {});
          }
        }

        // A quiet first-page reload must not forget how far we have paged.
        if (isMore || !quiet) setHasMore(pageToFetch < res.pagination.totalPages);
      } catch (err: any) {
        if (!isCurrent()) return;
        console.warn("Error fetching messages:", err);
        setError(err.message || "Failed to load messages");
      } finally {
        if (isMore) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        } else if (isCurrent()) {
          setLoadingInitial(false);
        }
      }
    },
    [selectedView, ownFolder, selectedAccountId, unreadOnly, debouncedQuery, latestRequest],
  );

  // The screen's current fetcher, for async work that outlives a filter change.
  const fetchRef = useRef(fetchMessages);
  fetchRef.current = fetchMessages;

  const hasMountedInboxRef = useRef(false);

  // An Undo pressed after leaving a message brings mail back into this list.
  useEffect(
    () =>
      onMailRestored(() => {
        void fetchRef.current(1, true);
        void loadAccounts();
      }),
    [loadAccounts],
  );

  const openFolderPicker = () => {
    setFolderModalVisible(true);
    api.folders.list().then(
      (res) => setFolderAccounts(res.accounts || []),
      (err) => console.warn("Could not load folders:", err),
    );
  };
  const openView = (view: string, folder: { id: string; title: string } | null = null) => {
    setSelectedView(view);
    setOwnFolder(folder);
    setFolderModalVisible(false);
  };
  const openAccount = (accountId: string | null) => {
    setSelectedAccountId(accountId);
    // A folder belongs to one account, so it does not survive the switch.
    if (ownFolder) openView("inbox");
    setAccountModalVisible(false);
  };

  useEffect(() => {
    if (isAuthenticated) {
      setSelectedIds(new Set());
      setSelectMode(false);
      fetchMessages(1);
    }
  }, [fetchMessages, isAuthenticated]);

  useFocusEffect(
    useCallback(() => {
      if (!isAuthenticated) return;
      if (!hasMountedInboxRef.current) {
        hasMountedInboxRef.current = true;
        return;
      }
      loadAccounts();
      fetchMessages(1, true);
    }, [isAuthenticated, loadAccounts, fetchMessages]),
  );

  const syncRunning = useRef(false);

  // The server sync can take minutes on a slow mailbox, so the spinner only
  // covers reloading what is stored; the sync carries on under a status line.
  const runSync = useCallback(async () => {
    if (syncRunning.current) return;
    syncRunning.current = true;
    const accountId = selectedAccountId || undefined;
    try {
      await runAction({
        label: "Sync mail",
        success: null,
        accountId: accountId ?? null,
        retryDelaysMs: [],
        run: () =>
          syncInBackground({
            trigger: () => api.sync.trigger({ accountId, waitMs: 3000 }),
            status: () => api.sync.status(accountId),
            reload: () => fetchRef.current(1, true),
            onSyncing: setSyncing,
          }),
      });
    } finally {
      syncRunning.current = false;
    }
  }, [selectedAccountId]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    void runSync();
    try {
      await Promise.all([fetchRef.current(1, true), loadAccounts()]);
    } finally {
      setRefreshing(false);
    }
  }, [runSync, loadAccounts]);

  const handleLoadMore = () => {
    if (!loadingMoreRef.current && hasMore && !loadingInitial) {
      fetchMessages(page + 1);
    }
  };

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Star/Unstar toggle
  const handleToggleStar = async (item: MessageListItem) => {
    const newStarred = !item.isStarred;
    // Optimistic update
    setMessages((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, isStarred: newStarred } : m)),
    );

    const setStar = (v: boolean) =>
      setMessages((prev) => prev.map((m) => (m.id === item.id ? { ...m, isStarred: v } : m)));
    await runAction({
      label: newStarred ? "Star" : "Unstar",
      success: newStarred ? "Starred" : "Star removed",
      accountId: item.accountId,
      run: () => api.messages.update(item.id, { isStarred: newStarred }),
      onFinalFailure: () => setStar(!newStarred), // revert
      onRetrySuccess: () => setStar(newStarred),
    });
  };

  // In Trash, "delete" removes mail for good, so it always asks.
  const confirmsDelete = preferences.confirmDelete || selectedView === "trash";

  const confirmDelete = (count: number, run: () => void) => {
    if (!confirmsDelete) {
      run();
      return;
    }
    const noun = count === 1 ? "this message" : `${count} messages`;
    const forever = selectedView === "trash";
    Alert.alert(
      forever ? `Delete ${noun} forever?` : `Move ${noun} to Trash?`,
      forever ? "This cannot be undone." : undefined,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: run },
      ],
    );
  };

  /** Undo for mail that just left this list: it also puts the rows back where they were. */
  const undoRemoval = (
    action: FilingAction,
    ids: ReadonlySet<string>,
    forever = action === "trash" && selectedView === "trash",
  ) => {
    const rows = messagesRef.current.map((item, index) => ({ item, index })).filter(({ item }) => ids.has(item.id));
    const list = fetchRef.current;
    return undoFiling(action, rows.map(({ item }) => item), {
      forever,
      onUndone: () => {
        // Another folder, search or filter is open by now.
        if (fetchRef.current !== list) return;
        setMessages((prev) => rows.reduce((all, { item, index }) => restoreItem(all, item, index), prev));
      },
    });
  };

  // One message leaving the list (archive, trash, spam, snooze, inbox).
  const removeOne = async (
    id: string,
    action: "archive" | "trash" | "spam" | "inbox" | "snooze" | "unsnooze",
    until?: Date,
  ) => {
    const index = messagesRef.current.findIndex((m) => m.id === id);
    const item = messagesRef.current[index];
    const remove = () => setMessages((prev) => prev.filter((m) => m.id !== id));
    const [label, success] = {
      archive: ["Archive", "Archived"],
      trash: ["Delete", selectedView === "trash" ? "Deleted forever" : "Moved to Trash"],
      spam: ["Report spam", "Reported as spam"],
      inbox: ["Move to Inbox", "Moved to Inbox"],
      snooze: ["Snooze", "Snoozed"],
      unsnooze: ["Unsnooze", "Back in the inbox"],
    }[action] as [string, string];
    const successAction = undoRemoval(action, new Set([id]));
    remove();
    await runAction({
      label,
      success,
      successAction,
      accountId: item?.accountId,
      run: () => api.messages.batch([id], action, undefined, until?.toISOString()),
      onFinalFailure: () => {
        if (item) setMessages((prev) => restoreItem(prev, item, index));
      },
      onRetrySuccess: remove,
    });
  };

  const handleDeleteOne = (id: string) => confirmDelete(1, () => removeOne(id, "trash"));

  const setRead = async (item: MessageListItem, isRead: boolean) => {
    const apply = (value: boolean) =>
      setMessages((prev) => prev.map((m) => (m.id === item.id ? { ...m, isRead: value } : m)));
    apply(isRead);
    await runAction({
      label: isRead ? "Mark read" : "Mark unread",
      success: isRead ? "Marked read" : "Marked unread",
      accountId: item.accountId,
      run: () => api.messages.update(item.id, { isRead }),
      onFinalFailure: () => apply(!isRead),
      onRetrySuccess: () => apply(isRead),
    });
  };

  const handleSwipe = (action: SwipeSpec["action"], item: MessageListItem) => {
    switch (action) {
      case "archive":
      case "spam":
        removeOne(item.id, action);
        break;
      case "trash":
        handleDeleteOne(item.id);
        break;
      case "read":
        setRead(item, !item.isRead);
        break;
      case "star":
        handleToggleStar(item);
        break;
      case "snooze":
        offerSnooze(item.id);
        break;
    }
  };

  const offerSnooze = (id: string) => setSheet(snoozeSheet((until) => removeOne(id, "snooze", until)));

  // "Mark all read" and "Empty" act on the whole folder, not just what is loaded.
  const runViewAction = async (action: "mark-read" | "delete") => {
    const done = () => {
      fetchRef.current(1);
      loadAccounts();
    };
    const ok = await runAction({
      label: action === "delete" ? `Empty ${selectedView}` : "Mark all as read",
      success: action === "delete" ? "Emptied" : "All marked as read",
      run: () => api.messages.viewAction(action, selectedView, selectedAccountId || undefined),
      onRetrySuccess: done,
    });
    if (ok !== undefined) done();
  };

  const confirmEmpty = () =>
    Alert.alert(
      `Empty ${selectedView === "trash" ? "Trash" : "Spam"}?`,
      "Every message in it is deleted for good. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Empty", style: "destructive", onPress: () => runViewAction("delete") },
      ],
    );

  // Batch selection mode
  const toggleSelectMode = () => {
    setSelectMode((prev) => !prev);
    setSelectedIds(new Set());
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleBatchAction = async (
    action: "archive" | "trash" | "mark-read" | "inbox" | "spam",
  ) => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const idSet = new Set(ids);
    const apply = () => {
      if (action === "mark-read") {
        setMessages((prev) => prev.map((m) => (idSet.has(m.id) ? { ...m, isRead: true } : m)));
      } else {
        setMessages((prev) => prev.filter((m) => !idSet.has(m.id)));
      }
      setSelectedIds(new Set());
      setSelectMode(false);
    };
    const verb = { archive: "Archive", trash: "Delete", "mark-read": "Mark read", inbox: "Move to Inbox", spam: "Report spam" }[action];
    try {
      setBatchLoading(true);
      const ok = await runAction({
        label: `${verb} ${ids.length} message${ids.length === 1 ? "" : "s"}`,
        success: (r) => `${verb}: ${r.affectedCount ?? ids.length} done`,
        successAction: action === "mark-read" ? null : undoRemoval(action, idSet),
        run: () => api.messages.batch(ids, action),
        onRetrySuccess: apply,
      });
      if (ok !== undefined) apply();
    } finally {
      setBatchLoading(false);
    }
  };

  const handleExecuteMove = async (
    action: "inbox" | "archive" | "spam" | "trash" | "move",
    folderId?: string,
  ) => {
    if (targetMessageIdsForMove.length === 0) return;
    const moveIds = [...targetMessageIdsForMove];
    const setIds = new Set(moveIds);
    const apply = () => {
      setMessages((prev) => prev.filter((m) => !setIds.has(m.id)));
      setSelectedIds(new Set());
      setSelectMode(false);
      loadAccounts();
    };
    try {
      setBatchLoading(true);
      const ok = await runAction({
        label: `Move ${moveIds.length} message${moveIds.length === 1 ? "" : "s"}`,
        success: "Moved",
        successAction: undoRemoval(action, setIds),
        run: () => api.messages.batch(moveIds, action, folderId),
        onRetrySuccess: apply,
      });
      if (ok !== undefined) apply();
    } finally {
      setBatchLoading(false);
      setTargetMessageIdsForMove([]);
    }
  };

  const cancelScheduled = (item: MessageListItem) => {
    Alert.alert("Cancel this scheduled message?", "It will not be sent.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel send",
        style: "destructive",
        onPress: async () => {
          const apply = () => setMessages((prev) => prev.filter((m) => m.id !== item.id));
          const ok = await runAction({
            label: "Cancel scheduled send",
            success: "Scheduled send cancelled",
            accountId: item.accountId,
            run: () => api.messages.delete(item.id),
            onRetrySuccess: apply,
          });
          if (ok !== undefined) apply();
        },
      },
    ]);
  };

  const handleRowLongPress = (item: MessageListItem) => {
    if (item.isScheduled) {
      cancelScheduled(item);
      return;
    }
    const inSpam = selectedView === "spam";
    setSheet({
      title: item.subject || "(No Subject)",
      subtitle: `From: ${item.fromName || item.fromAddress}`,
      items: [
        { label: item.isRead ? "Mark as unread" : "Mark as read", onPress: () => setRead(item, !item.isRead) },
        selectedView === "snoozed"
          ? { label: "Unsnooze", onPress: () => removeOne(item.id, "unsnooze") }
          : { label: "Snooze…", keepOpen: true, onPress: () => offerSnooze(item.id) },
        { label: "Archive", onPress: () => removeOne(item.id, "archive") },
        {
          label: "Move to folder…",
          onPress: () => {
            setTargetMessageIdsForMove([item.id]);
            setMoveModalVisible(true);
          },
        },
        inSpam
          ? { label: "Not spam", onPress: () => removeOne(item.id, "inbox") }
          : { label: "Report spam", onPress: () => removeOne(item.id, "spam") },
        {
          label: "Select messages",
          onPress: () => {
            setSelectMode(true);
            setSelectedIds(new Set([item.id]));
          },
        },
        {
          label: selectedView === "trash" ? "Delete forever" : "Delete",
          destructive: true,
          onPress: () => handleDeleteOne(item.id),
        },
      ],
    });
  };

  const openMessage = (item: MessageListItem) => {
    if (selectedView === "drafts" || item.folder?.specialUse === "\\Drafts") {
      router.push(`/compose?draftId=${item.id}`);
    } else {
      router.push(`/message/${item.id}`);
    }
  };

  // Rows are memoised, so they get one stable set of actions that always calls
  // the current handlers.
  const handlers = useRef<RowActions>(null!);
  handlers.current = {
    open: openMessage,
    longPress: handleRowLongPress,
    toggleStar: handleToggleStar,
    toggleSelect: toggleSelected,
    swipe: handleSwipe,
  };
  const rowActions = useRef<RowActions>({
    open: (m) => handlers.current.open(m),
    longPress: (m) => handlers.current.longPress(m),
    toggleStar: (m) => handlers.current.toggleStar(m),
    toggleSelect: (id) => handlers.current.toggleSelect(id),
    swipe: (action, m) => handlers.current.swipe(action, m),
  }).current;

  const renderRow = useCallback(
    ({ item }: { item: MessageListItem }) => (
      <SwipeableMessageRow
        message={item}
        selectMode={selectMode}
        selected={selectedIds.has(item.id)}
        confirmsDelete={confirmsDelete}
        actions={rowActions}
      />
    ),
    [selectMode, selectedIds, confirmsDelete, rowActions],
  );

  const getAccountLabel = () => {
    if (!selectedAccountId) return "All Inboxes";
    const found = accounts.find((a) => a.id === selectedAccountId);
    return found ? found.label : "Account";
  };

  const getViewLabel = () => {
    if (ownFolder) return ownFolder.title;
    const found = FOLDERS.find((f) => f.id === selectedView);
    return found ? found.label : "Inbox";
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={["top", "left", "right"]}
    >
      {/* Top Header & Search Bar */}
      <View
        style={[styles.headerContainer, { borderBottomColor: colors.border }]}
      >
        <View style={styles.topRow}>
          <TouchableOpacity
            style={[
              styles.accountSelectorButton,
              { backgroundColor: colors.surfaceHighlight },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Account: ${getAccountLabel()}`}
            onPress={() => setAccountModalVisible(true)}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.accountSelectorText,
                { color: colors.textPrimary },
              ]}
            >
              {getAccountLabel()}
            </Text>
            <ChevronDown
              size={16}
              color={colors.textSecondary}
              style={{ marginLeft: 4 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.folderSelectorButton,
              { backgroundColor: colors.surfaceHighlight },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Folder: ${getViewLabel()}`}
            onPress={openFolderPicker}
          >
            <Text
              numberOfLines={1}
              style={[styles.folderSelectorText, { color: colors.textPrimary }]}
            >
              {getViewLabel()}
            </Text>
            <ChevronDown
              size={16}
              color={colors.textSecondary}
              style={{ marginLeft: 4 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.unreadChip,
              {
                backgroundColor: unreadOnly
                  ? colors.primaryLight
                  : colors.surfaceHighlight,
                borderColor: unreadOnly ? colors.primary : colors.border,
              },
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: unreadOnly }}
            onPress={() => setUnreadOnly(!unreadOnly)}
          >
            <Text
              style={[
                styles.unreadChipText,
                { color: unreadOnly ? colors.primary : colors.textSecondary },
              ]}
            >
              Unread
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.selectChip,
              {
                backgroundColor: selectMode
                  ? colors.primaryLight
                  : colors.surfaceHighlight,
                borderColor: selectMode ? colors.primary : colors.border,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Select messages"
            accessibilityState={{ selected: selectMode }}
            onPress={toggleSelectMode}
          >
            <ListChecks
              size={15}
              color={selectMode ? colors.primary : colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        {/* Search Bar */}
        <View
          style={[
            styles.searchBar,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Search
            size={18}
            color={colors.textMuted}
            style={styles.searchIcon}
          />
          <TextInput
            style={[styles.searchInput, { color: colors.textPrimary }]}
            placeholder="Search mail (e.g. from: invoice, subject: update)..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={handleSearchChange}
            clearButtonMode="while-editing"
            autoCapitalize="none"
          />
          {searchQuery ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={14}
              onPress={() => handleSearchChange("")}
            >
              <X size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {syncing && (
        <View
          style={[styles.syncBar, { backgroundColor: colors.surfaceHighlight }]}
          accessibilityLiveRegion="polite"
        >
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.syncText, { color: colors.textSecondary }]}>
            Checking for new mail…
          </Text>
        </View>
      )}

      {/* Network / Error Notice */}
      {error && (
        <View
          style={[styles.errorBar, { backgroundColor: colors.dangerLight }]}
        >
          <Text style={[styles.errorText, { color: colors.danger }]}>
            {error}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => fetchMessages(1)}
            style={styles.retryButton}
          >
            <RotateCw
              size={14}
              color={colors.danger}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.retryText, { color: colors.danger }]}>
              Retry
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Whole-folder actions */}
      {!loadingInitial && !selectMode && !debouncedQuery && messages.length > 0 &&
        ["inbox", "archive", "spam", "trash", "all"].includes(selectedView) &&
        (messages.some((m) => !m.isRead) || selectedView === "spam" || selectedView === "trash") && (
          <View style={styles.viewActions}>
            {messages.some((m) => !m.isRead) && (
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.viewAction}
                onPress={() => runViewAction("mark-read")}
              >
                <CheckCheck size={16} color={colors.primary} />
                <Text style={[styles.viewActionText, { color: colors.primary }]}>Mark all read</Text>
              </TouchableOpacity>
            )}
            {(selectedView === "spam" || selectedView === "trash") && (
              <TouchableOpacity accessibilityRole="button" style={styles.viewAction} onPress={confirmEmpty}>
                <Trash2 size={16} color={colors.danger} />
                <Text style={[styles.viewActionText, { color: colors.danger }]}>
                  Empty {selectedView === "trash" ? "Trash" : "Spam"}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

      {/* Message List */}
      {loadingInitial ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textMuted }]}>
            Loading messages...
          </Text>
        </View>
      ) : (
        <FlatList
          data={messages}
          // Keeps the last message clear of the button.
          contentContainerStyle={{ paddingBottom: 96 }}
          keyExtractor={(item) => item.id}
          renderItem={renderRow}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={11}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            accounts.length === 0 && !accountsLoaded ? null : accounts.length === 0 ? (
              <EmptyState
                icon={<Mail size={56} color={colors.primary} />}
                title="Hey! This is empty"
                description="Add your first email account to start. OmniMail is an email aggregator, not a mail server — connect your existing accounts (Gmail, Fastmail, iCloud, custom IMAP) to manage all your mail in one place."
                actionTitle="Add Your First Account"
                onAction={() => setAddAccountModalVisible(true)}
              />
            ) : (
              <EmptyState
                icon={
                  selectedView === "spam" ? (
                    <ShieldAlert size={48} color={colors.textMuted} />
                  ) : (
                    <Inbox size={48} color={colors.textMuted} />
                  )
                }
                title={
                  selectedView === "spam"
                    ? "No spam messages"
                    : "No messages found"
                }
                description={
                  searchQuery
                    ? "No results matching your query."
                    : selectedView === "spam"
                      ? "Hooray, your spam folder is completely clean!"
                      : unreadOnly
                        ? "You have caught up with all unread mail."
                        : "This folder is currently empty."
                }
                actionTitle="Sync Now"
                onAction={handleRefresh}
              />
            )
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : null
          }
        />
      )}

      {/* Floating Compose Button */}
      {!selectMode && (
        <TouchableOpacity
          style={[styles.fab, { backgroundColor: colors.primaryDark }]}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Compose"
          onPress={() => router.push("/compose")}
        >
          <Edit size={22} color="#FFFFFF" />
        </TouchableOpacity>
      )}

      {/* Batch Selection Action Bar */}
      {selectMode && (
        <View
          style={[
            styles.batchBar,
            { backgroundColor: colors.surface, borderTopColor: colors.border },
          ]}
        >
          <TouchableOpacity
            accessibilityRole="button"
            style={styles.batchBtn}
            disabled={batchLoading || selectedIds.size === 0}
            onPress={() => handleBatchAction("mark-read")}
          >
            <MailOpen
              size={18}
              color={
                selectedIds.size === 0 ? colors.textMuted : colors.textPrimary
              }
            />
            <Text
              style={[
                styles.batchBtnText,
                {
                  color:
                    selectedIds.size === 0
                      ? colors.textMuted
                      : colors.textPrimary,
                },
              ]}
            >
              Mark Read
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.batchBtn}
            disabled={batchLoading || selectedIds.size === 0}
            onPress={() => handleBatchAction("archive")}
          >
            <Archive
              size={18}
              color={
                selectedIds.size === 0 ? colors.textMuted : colors.textPrimary
              }
            />
            <Text
              style={[
                styles.batchBtnText,
                {
                  color:
                    selectedIds.size === 0
                      ? colors.textMuted
                      : colors.textPrimary,
                },
              ]}
            >
              Archive
            </Text>
          </TouchableOpacity>

          {selectedView === "spam" ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.batchBtn}
              disabled={batchLoading || selectedIds.size === 0}
              onPress={() => handleBatchAction("inbox")}
            >
              <Inbox
                size={18}
                color={selectedIds.size === 0 ? colors.textMuted : colors.success}
              />
              <Text
                style={[
                  styles.batchBtnText,
                  { color: selectedIds.size === 0 ? colors.textMuted : colors.success },
                ]}
              >
                Not Spam
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.batchBtn}
              disabled={batchLoading || selectedIds.size === 0}
              onPress={() => handleBatchAction("spam")}
            >
              <ShieldAlert
                size={18}
                color={selectedIds.size === 0 ? colors.textMuted : colors.warning}
              />
              <Text
                style={[
                  styles.batchBtnText,
                  { color: selectedIds.size === 0 ? colors.textMuted : colors.warning },
                ]}
              >
                Spam
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.batchBtn}
            disabled={batchLoading || selectedIds.size === 0}
            onPress={() => {
              setTargetMessageIdsForMove(Array.from(selectedIds));
              setMoveModalVisible(true);
            }}
          >
            <FolderInput
              size={18}
              color={
                selectedIds.size === 0 ? colors.textMuted : colors.textPrimary
              }
            />
            <Text
              style={[
                styles.batchBtnText,
                {
                  color:
                    selectedIds.size === 0
                      ? colors.textMuted
                      : colors.textPrimary,
                },
              ]}
            >
              Move
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.batchBtn}
            disabled={batchLoading || selectedIds.size === 0}
            onPress={() => confirmDelete(selectedIds.size, () => handleBatchAction("trash"))}
          >
            <Trash2
              size={18}
              color={selectedIds.size === 0 ? colors.textMuted : colors.danger}
            />
            <Text
              style={[
                styles.batchBtnText,
                {
                  color:
                    selectedIds.size === 0 ? colors.textMuted : colors.danger,
                },
              ]}
            >
              Delete
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.batchBtn} onPress={toggleSelectMode}>
            <X size={18} color={colors.textSecondary} />
            <Text
              style={[styles.batchBtnText, { color: colors.textSecondary }]}
            >
              Cancel
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <ActionSheet sheet={sheet} onClose={() => setSheet(null)} />

      {/* Account Selector Modal */}
      <Modal
        visible={accountModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAccountModalVisible(false)}
      >
        <TouchableOpacity
          // The backdrop must not swallow the list for screen readers.
          accessible={false}
          onAccessibilityEscape={() => setAccountModalVisible(false)}
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setAccountModalVisible(false)}
        >
          <View
            style={[
              styles.modalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Select Account
            </Text>
            <ScrollView>
              <TouchableOpacity
                accessibilityRole="button"
                style={[
                  styles.modalItem,
                  {
                    backgroundColor:
                      selectedAccountId === null
                        ? colors.surfaceHighlight
                        : "transparent",
                  },
                ]}
                onPress={() => openAccount(null)}
              >
                <Text
                  style={[styles.modalItemText, { color: colors.textPrimary }]}
                >
                  All Inboxes
                </Text>
                {selectedAccountId === null && (
                  <Check size={18} color={colors.primary} />
                )}
              </TouchableOpacity>

              {accounts.map((acc) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={acc.id}
                  style={[
                    styles.modalItem,
                    {
                      backgroundColor:
                        selectedAccountId === acc.id
                          ? colors.surfaceHighlight
                          : "transparent",
                    },
                  ]}
                  onPress={() => openAccount(acc.id)}
                >
                  <View>
                    <Text
                      style={[
                        styles.modalItemText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {acc.label}
                    </Text>
                    <Text
                      style={[
                        styles.modalItemSubtext,
                        { color: colors.textMuted },
                      ]}
                    >
                      {acc.emailAddress}
                    </Text>
                  </View>
                  {selectedAccountId === acc.id && (
                    <Check size={18} color={colors.primary} />
                  )}
                </TouchableOpacity>
              ))}

              <TouchableOpacity
                accessibilityRole="button"
                style={[
                  styles.modalItem,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: colors.border,
                    marginTop: 4,
                  },
                ]}
                onPress={() => {
                  setAccountModalVisible(false);
                  setAddAccountModalVisible(true);
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Plus size={16} color={colors.primary} />
                  <Text
                    style={[
                      styles.modalItemText,
                      {
                        color: colors.primary,
                        fontWeight: Typography.weights.semibold,
                      },
                    ]}
                  >
                    Add Email Account
                  </Text>
                </View>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Folder Selector Modal */}
      <Modal
        visible={folderModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFolderModalVisible(false)}
      >
        <TouchableOpacity
          // The backdrop must not swallow the list for screen readers.
          accessible={false}
          onAccessibilityEscape={() => setFolderModalVisible(false)}
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setFolderModalVisible(false)}
        >
          <View
            style={[
              styles.modalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Select Folder View
            </Text>
            <ScrollView>
              {FOLDERS.map((f) => {
                const IconComponent = f.icon;
                const isSelected = !ownFolder && selectedView === f.id;
                return (
                  <TouchableOpacity
                    key={f.id}
                    style={[
                      styles.modalItem,
                      {
                        backgroundColor: isSelected
                          ? colors.surfaceHighlight
                          : "transparent",
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => openView(f.id)}
                  >
                    <View
                      style={{ flexDirection: "row", alignItems: "center" }}
                    >
                      <IconComponent
                        size={18}
                        color={
                          isSelected ? colors.primary : colors.textSecondary
                        }
                        style={{ marginRight: 12 }}
                      />
                      <Text
                        style={[
                          styles.modalItemText,
                          {
                            color: isSelected
                              ? colors.primary
                              : colors.textPrimary,
                            fontWeight: isSelected
                              ? Typography.weights.semibold
                              : Typography.weights.regular,
                          },
                        ]}
                      >
                        {f.label}
                      </Text>
                    </View>
                    {isSelected && <Check size={18} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}
              {folderAccounts
                .filter((account) => !selectedAccountId || account.id === selectedAccountId)
                .map((account) => ({ account, folders: ownFolders(account.folders) }))
                .filter(({ folders }) => folders.length > 0)
                .map(({ account, folders }) => (
                  <View key={account.id}>
                    <Text style={[styles.folderGroupTitle, { color: colors.textSecondary }]}>{account.label}</Text>
                    {folders.map((folder) => {
                      const isSelected = ownFolder?.id === folder.id;
                      return (
                        <TouchableOpacity
                          key={folder.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          style={[
                            styles.modalItem,
                            { backgroundColor: isSelected ? colors.surfaceHighlight : "transparent" },
                          ]}
                          onPress={() => openView("folder", { id: folder.id, title: folderTitle(folder) })}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                            <FolderIcon
                              size={18}
                              color={isSelected ? colors.primary : colors.textSecondary}
                              style={{ marginRight: 12 }}
                            />
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.modalItemText,
                                { flex: 1, color: isSelected ? colors.primary : colors.textPrimary },
                              ]}
                            >
                              {folderTitle(folder)}
                            </Text>
                          </View>
                          {folder.unreadCount > 0 ? (
                            <Text style={{ color: colors.textSecondary, marginRight: isSelected ? 8 : 0 }}>
                              {folder.unreadCount}
                            </Text>
                          ) : null}
                          {isSelected && <Check size={18} color={colors.primary} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))}
              <TouchableOpacity
                accessibilityRole="button"
                style={[
                  styles.modalItem,
                  { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 4 },
                ]}
                onPress={() => {
                  setFolderModalVisible(false);
                  router.push("/folders" as any);
                }}
              >
                <Text
                  style={[styles.modalItemText, { color: colors.primary, fontWeight: Typography.weights.semibold }]}
                >
                  Manage folders
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Add Account Modal */}
      <AddAccountModal
        visible={addAccountModalVisible}
        onClose={() => setAddAccountModalVisible(false)}
        onAccountAdded={() => {
          loadAccounts();
          handleRefresh();
        }}
      />

      {/* Move Folder Modal */}
      <MoveFolderModal
        visible={moveModalVisible}
        onClose={() => {
          setMoveModalVisible(false);
          setTargetMessageIdsForMove([]);
        }}
        onSelectDestination={handleExecuteMove}
        title={
          targetMessageIdsForMove.length > 1
            ? `Move ${targetMessageIdsForMove.length} Messages`
            : "Move Message"
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  folderGroupTitle: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
    marginLeft: Spacing.md,
  },
  container: {
    flex: 1,
  },
  headerContainer: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: Spacing.sm,
  },
  accountSelectorButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    minHeight: 44,
    borderRadius: 8,
    marginRight: 6,
    maxWidth: 140,
  },
  accountSelectorText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  folderSelectorButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    minHeight: 44,
    borderRadius: 8,
    marginRight: 6,
    maxWidth: 120,
  },
  folderSelectorText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.medium,
  },
  unreadChip: {
    paddingHorizontal: 10,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    marginLeft: "auto",
  },
  unreadChipText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  selectChip: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    marginLeft: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  batchBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  batchBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  batchBtnText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
    marginTop: 4,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: Spacing.md,
    height: 40,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: Typography.sizes.sm,
    paddingVertical: 4,
  },
  viewActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Spacing.lg,
    paddingHorizontal: Spacing.md,
  },
  viewAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
  },
  viewActionText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  syncBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 6,
  },
  syncText: {
    fontSize: 13,
  },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  errorText: {
    fontSize: Typography.sizes.xs,
    flex: 1,
  },
  retryButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: Spacing.sm,
  },
  retryText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: Spacing.md,
    fontSize: Typography.sizes.sm,
  },
  footerLoader: {
    paddingVertical: Spacing.lg,
    alignItems: "center",
  },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    padding: Spacing.xl,
  },
  modalContent: {
    borderRadius: 16,
    borderWidth: 1,
    padding: Spacing.lg,
    maxHeight: "70%",
  },
  modalTitle: {
    fontSize: Typography.sizes.md,
    fontWeight: Typography.weights.bold,
    marginBottom: Spacing.md,
  },
  modalItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 4,
  },
  modalItemText: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.medium,
  },
  modalItemSubtext: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
});
