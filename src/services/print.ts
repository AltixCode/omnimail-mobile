import { stripActiveContent } from "./emailHtml.ts";

export interface PrintableMail {
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  bodyHtml: string | null;
  bodyText: string | null;
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A mail as one page for the print dialog. No script runs in it. */
export function printableHtml(mail: PrintableMail, { remoteImages = false }: { remoteImages?: boolean } = {}): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${remoteImages ? " https: http:" : ""}`;
  const row = (label: string, value: string) => (value ? `<div><b>${label}:</b> ${escape(value)}</div>` : "");
  const body = mail.bodyHtml ? stripActiveContent(mail.bodyHtml) : `<pre>${escape(mail.bodyText ?? "")}</pre>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<style>body{font:12pt sans-serif;color:#000;margin:24px}h1{font-size:16pt;margin:0 0 8px}header{border-bottom:1px solid #999;padding-bottom:10px;margin-bottom:16px;font-size:10pt}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}img{max-width:100%}</style></head>
<body><header><h1>${escape(mail.subject || "(No Subject)")}</h1>${row("From", mail.from)}${row("To", mail.to)}${row("Cc", mail.cc)}${row("Date", mail.date)}</header>${body}</body></html>`;
}
