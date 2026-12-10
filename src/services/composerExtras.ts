const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The account's plain-text signature as composer HTML, with the usual "-- " mark. */
export function signatureHtml(signature: string | null | undefined): string {
  if (!signature?.trim()) return "";
  const lines = ["-- ", ...signature.trimEnd().split(/\r?\n/)];
  // One paragraph, so the lines are not spread apart like separate paragraphs.
  return `<p>${lines.map(escape).join("<br>")}</p>`;
}

export function withSignature(bodyHtml: string, signature: string | null | undefined): string {
  const block = signatureHtml(signature);
  return block ? `${bodyHtml}<p><br></p>${block}` : bodyHtml;
}

export interface ForwardedAttachment {
  sourceAttachmentId: string;
  filename: string;
  contentType: string;
  size: number;
}

/** Real attachments of the original; images already shown inline in its body are not repeated. */
export function forwardedAttachments(
  attachments:
    | Array<{ id: string; filename: string; contentType: string; size: number; contentId?: string | null }>
    | undefined,
  bodyHtml: string | null | undefined,
): ForwardedAttachment[] {
  return (attachments ?? [])
    .filter((a) => !(a.contentId && bodyHtml?.includes(`cid:${a.contentId.replace(/^<|>$/g, "")}`)))
    .map((a) => ({
      sourceAttachmentId: a.id,
      filename: a.filename,
      contentType: a.contentType,
      size: a.size,
    }));
}

const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();

/** True when a reopened draft already holds the signature, so it is not added twice. */
export function containsSignature(bodyHtml: string, signature: string | null | undefined): boolean {
  if (!signature?.trim()) return false;
  return plain(bodyHtml).includes(`-- ${signature.replace(/\s+/g, " ").trim()}`);
}

/** The quoted original under a forward. Its own HTML is kept; headers are escaped. */
export function forwardedBody(original: {
  fromName?: string | null;
  fromAddress: string;
  date: string;
  subject?: string | null;
  bodyHtml?: string | null;
  bodyText?: string | null;
}): string {
  const date = new Date(original.date);
  const sender = original.fromName
    ? `${original.fromName} <${original.fromAddress}>`
    : original.fromAddress;
  const headers = [
    "---------- Forwarded message ---------",
    `From: ${sender}`,
    `Date: ${Number.isNaN(date.getTime()) ? original.date : date.toLocaleString()}`,
    `Subject: ${original.subject ?? ""}`,
  ];
  const content = original.bodyHtml || escape(original.bodyText ?? "").replace(/\r?\n/g, "<br>");
  return `<p><br></p><p>${headers.map(escape).join("<br>")}</p>${content}`;
}
