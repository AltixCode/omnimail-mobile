export type FilingAction = "archive" | "trash" | "spam" | "inbox" | "move" | "snooze" | "unsnooze";

export interface UndoStep {
  messageIds: string[];
  action: "move" | "unsnooze";
  folderId?: string;
}

/** The calls that take a filing action back; none when it cannot be taken back. */
export function undoSteps(
  action: FilingAction,
  messages: ReadonlyArray<{ id: string; folderId: string }>,
  { forever = false }: { forever?: boolean } = {},
): UndoStep[] {
  if (forever || action === "unsnooze" || messages.length === 0) return [];
  if (action === "snooze") return [{ messageIds: messages.map((m) => m.id), action: "unsnooze" }];
  const byFolder = new Map<string, string[]>();
  for (const { id, folderId } of messages) {
    if (!folderId) continue;
    const ids = byFolder.get(folderId);
    if (ids) ids.push(id);
    else byFolder.set(folderId, [id]);
  }
  return [...byFolder].map(([folderId, messageIds]) => ({ messageIds, action: "move", folderId }));
}
