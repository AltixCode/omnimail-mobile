import { safeFileName } from "./files.ts";

export type AttachmentAction = "open" | "share";

export interface AttachmentDeps {
  cacheDirectory: string;
  makeDirectory(uri: string): Promise<void>;
  download(toUri: string): Promise<{ status: number; uri: string }>;
  view(uri: string, mimeType: string): Promise<void>;
  share(uri: string, mimeType: string): Promise<void>;
}

/** Downloads an attachment, then previews it natively or hands it to another app. */
export async function handleAttachment(
  att: { id: string; filename: string; contentType: string },
  action: AttachmentAction,
  deps: AttachmentDeps,
): Promise<void> {
  // One folder per attachment keeps the real file name without two mails colliding.
  const folder = `${deps.cacheDirectory}attachments/${safeFileName(att.id)}/`;
  await deps.makeDirectory(folder);
  const res = await deps.download(`${folder}${safeFileName(att.filename)}`);
  if (res.status !== 200) throw new Error(`Server returned HTTP ${res.status}`);

  if (action === "open") {
    try {
      return await deps.view(res.uri, att.contentType);
    } catch {
      // Nothing on the device can preview it; another app may still take it.
    }
  }
  await deps.share(res.uri, att.contentType);
}
