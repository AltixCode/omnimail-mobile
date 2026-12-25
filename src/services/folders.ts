import type { Folder } from "../types";

const STANDARD_USES = ["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk", "\\Archive", "\\All", "\\Flagged", "\\Important"];

/** The folders people made themselves: those without a view of their own. */
export function ownFolders<T extends Pick<Folder, "path" | "specialUse" | "role">>(folders: readonly T[]): T[] {
  return folders.filter(
    (f) =>
      !f.role &&
      !STANDARD_USES.includes(f.specialUse ?? "") &&
      f.path.toUpperCase() !== "INBOX" &&
      !/^\[(gmail|google mail)\]$/i.test(f.path),
  );
}

/** "INBOX/Work/2026" as "Work / 2026". */
export function folderTitle({ name, path }: Pick<Folder, "name" | "path">): string {
  const dotted = !path.includes("/") && path !== name;
  const parts = path.split(dotted ? "." : "/").filter(Boolean);
  if (parts.length > 1 && /^(inbox|\[(gmail|google mail)\])$/i.test(parts[0]!)) parts.shift();
  return parts.join(" / ") || name;
}
