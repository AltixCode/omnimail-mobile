interface CardMessage {
  subject?: string | null;
  snippet?: string | null;
  isRead: boolean;
  isStarred: boolean;
  hasAttachments?: boolean;
  hasCalendarInvite?: boolean;
}

/** What a screen reader says for a message row, including what the eye gets from icons and bold text. */
export function cardLabel(message: CardMessage, sender: string, date: string): string {
  return [
    !message.isRead && "Unread",
    sender,
    date,
    message.subject || "No subject",
    message.snippet,
    message.hasCalendarInvite && "calendar invitation",
    message.hasAttachments && "has attachments",
    message.isStarred && "starred",
  ]
    .filter(Boolean)
    .join(", ");
}
