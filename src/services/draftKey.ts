/** Identifies what the user has written, to tell an edited message from an untouched one. */
export function draftContentKey(draft: {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  bodyHtml: string;
  attachments: Array<{ name: string; size: number; uri?: string; sourceAttachmentId?: string }>;
}): string {
  const body = /^(\s|&nbsp;|<br\s*\/?>|<\/?(div|p)>)*$/i.test(draft.bodyHtml) ? "" : draft.bodyHtml;
  return JSON.stringify([
    draft.to,
    draft.cc,
    draft.bcc,
    draft.subject.trim(),
    body,
    draft.attachments.map((a) => `${a.name}:${a.size}:${a.uri ?? a.sourceAttachmentId ?? ""}`),
  ]);
}
