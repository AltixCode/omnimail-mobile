import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, TextInput, View } from "react-native";
import { Pencil, Trash2 } from "lucide-react-native";
import { Button } from "../src/components/Button";
import { FormScreen, IconButton, Section, formStyles, useInputStyle } from "../src/components/FormParts";
import { useTheme } from "../src/context/ThemeContext";
import { api } from "../src/services/api";
import { errorMessage, runAction } from "../src/services/feedback";
import { folderTitle, ownFolders } from "../src/services/folders";
import type { Folder } from "../src/types";

interface FolderAccount {
  id: string;
  label: string;
  emailAddress: string;
  folders: Folder[];
}

export default function FoldersScreen() {
  const { colors } = useTheme();
  const inputStyle = useInputStyle();
  const [accounts, setAccounts] = useState<FolderAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api.folders.list().then(
        (res) => {
          setAccounts(res.accounts || []);
          setError(null);
        },
        (err) => setError(errorMessage(err)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  /** Runs one change on the mail server and shows the folders as they are after it. */
  const change = async (label: string, success: string, accountId: string, run: () => Promise<unknown>) => {
    setBusy(true);
    try {
      const ok = await runAction({ label, success, accountId, retryDelaysMs: [], run: async () => (await run(), true), onRetrySuccess: load });
      await load();
      return ok === true;
    } finally {
      setBusy(false);
    }
  };

  const create = async (account: FolderAccount) => {
    const name = names[account.id]?.trim();
    if (!name || busy) return;
    if (await change("Create folder", `${name} created`, account.id, () => api.folders.create(account.id, name))) {
      setNames((all) => ({ ...all, [account.id]: "" }));
    }
  };

  const rename = async (folder: Folder) => {
    const name = renaming?.name.trim();
    if (!name || busy) return;
    if (name === folder.name || (await change("Rename folder", `Renamed to ${name}`, folder.accountId, () => api.folders.rename(folder.id, name)))) {
      setRenaming(null);
    }
  };

  const confirmDelete = (folder: Folder) =>
    Alert.alert(`Delete ${folderTitle(folder)}?`, "The folder is deleted on the mail server too. Mail in it moves to Trash; Gmail keeps it in All Mail.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => void change("Delete folder", "Folder deleted", folder.accountId, () => api.folders.remove(folder.id)),
      },
    ]);

  return (
    <FormScreen title="Folders">
      {error ? (
        <Text accessibilityRole="alert" style={[formStyles.block, { color: colors.danger }]}>{error}</Text>
      ) : !accounts ? (
        <ActivityIndicator color={colors.primary} />
      ) : null}
      {accounts?.map((account) => {
        const folders = ownFolders(account.folders);
        return (
          <Section key={account.id} title={account.label || account.emailAddress}>
            {folders.length === 0 ? (
              <Text style={[formStyles.block, { color: colors.textSecondary }]}>No folders of your own yet.</Text>
            ) : null}
            {folders.map((folder) =>
              renaming?.id === folder.id ? (
                <View key={folder.id} style={formStyles.block}>
                  <TextInput
                    accessibilityLabel={`New name for ${folderTitle(folder)}`}
                    style={inputStyle}
                    autoFocus
                    maxLength={100}
                    value={renaming.name}
                    onChangeText={(name) => setRenaming({ id: folder.id, name })}
                    onSubmitEditing={() => void rename(folder)}
                    returnKeyType="done"
                  />
                  <View style={[formStyles.chips, { justifyContent: "flex-end" }]}>
                    <Button title="Cancel" variant="secondary" onPress={() => setRenaming(null)} />
                    <Button title="Rename" onPress={() => void rename(folder)} loading={busy} />
                  </View>
                </View>
              ) : (
                <View key={folder.id} style={formStyles.toggleRow}>
                  <View style={formStyles.toggleText}>
                    <Text style={[formStyles.label, { color: colors.textPrimary }]}>{folderTitle(folder)}</Text>
                    <Text style={[formStyles.detail, { color: colors.textSecondary }]}>
                      {folder.totalCount} {folder.totalCount === 1 ? "message" : "messages"}
                    </Text>
                  </View>
                  <IconButton label={`Rename ${folderTitle(folder)}`} onPress={() => setRenaming({ id: folder.id, name: folder.name })}>
                    <Pencil size={18} color={colors.textSecondary} />
                  </IconButton>
                  <IconButton label={`Delete ${folderTitle(folder)}`} onPress={() => confirmDelete(folder)}>
                    <Trash2 size={18} color={colors.danger} />
                  </IconButton>
                </View>
              ),
            )}
            <View style={formStyles.block}>
              <TextInput
                accessibilityLabel={`New folder in ${account.label}`}
                style={inputStyle}
                placeholder="New folder"
                placeholderTextColor={colors.textMuted}
                maxLength={100}
                value={names[account.id] ?? ""}
                onChangeText={(name) => setNames((all) => ({ ...all, [account.id]: name }))}
                onSubmitEditing={() => void create(account)}
                returnKeyType="done"
              />
              {names[account.id]?.trim() ? (
                <Button title="Create folder" onPress={() => void create(account)} loading={busy} style={{ marginTop: 8 }} />
              ) : null}
            </View>
          </Section>
        );
      })}
    </FormScreen>
  );
}
