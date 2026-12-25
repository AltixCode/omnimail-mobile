import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { handleAttachment, type AttachmentAction } from "./attachments";
import { getAuthToken, getServerUrl } from "./storage";

/** Downloads a file from the mail server's API byte for byte, then opens or shares it. */
export async function openServerFile(
  path: string,
  file: { id: string; filename: string; contentType: string },
  action: AttachmentAction,
): Promise<void> {
  const [serverUrl, token] = await Promise.all([getServerUrl(), getAuthToken()]);
  const url = `${serverUrl.replace(/\/+$/, "")}${path}`;
  await handleAttachment(file, action, {
    cacheDirectory: FileSystem.cacheDirectory!,
    makeDirectory: (uri) => FileSystem.makeDirectoryAsync(uri, { intermediates: true }),
    download: (uri) =>
      FileSystem.downloadAsync(url, uri, { headers: token ? { Authorization: `Bearer ${token}` } : {} }),
    view: async (uri, mimeType) => {
      // Loaded on use: its native half does not exist on web, where importing it throws.
      const { viewDocument } = await import("@react-native-documents/viewer");
      await viewDocument({ uri, mimeType, grantPermissions: "read" });
    },
    share: (uri, mimeType) => Sharing.shareAsync(uri, { mimeType, dialogTitle: file.filename }),
  });
}
