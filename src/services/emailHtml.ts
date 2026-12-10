/**
 * Mail is untrusted HTML. The content security policy is what actually stops it
 * running code or loading tracking images; stripping the markup is a second net.
 */
export function stripActiveContent(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?(<\/script\s*>|$)/gi, "")
    .replace(/<(iframe|object|embed|frame|frameset|applet)\b[\s\S]*?(<\/\1\s*>|\/?>)/gi, "")
    .replace(/<\/(iframe|object|embed|frame|frameset|applet)\s*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi, "")
    .replace(/<[a-z][^>]*>/gi, (tag) =>
      tag
        .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/(href|src|action)\s*=\s*(["']?)\s*javascript:[^"'\s>]*\2/gi, ""),
    );
}

export function contentSecurityPolicy(nonce: string, remoteImages: boolean): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    `img-src data: cid:${remoteImages ? " https: http:" : ""}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ") + ";";
}

/** What to do when the message view is asked to navigate. */
export function linkAction(url: string): "load" | "browser" | "compose" | "block" {
  if (/^about:blank(#.*)?$/i.test(url)) return "load";
  if (/^(https?|tel):/i.test(url)) return "browser";
  if (/^mailto:/i.test(url)) return "compose";
  return "block";
}
