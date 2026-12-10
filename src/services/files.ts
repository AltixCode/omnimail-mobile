const MAX = 120;

/**
 * An attachment name is chosen by whoever sent the mail, so it must not be able
 * to point outside the cache folder or break the file URI.
 */
export function safeFileName(name: string): string {
  const base = (name.split(/[/\\]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f#?%*:|"<>]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!base) return "attachment";
  if (base.length <= MAX) return base;
  const dot = base.lastIndexOf(".");
  const extension = dot > 0 && base.length - dot <= 10 ? base.slice(dot) : "";
  return base.slice(0, MAX - extension.length) + extension;
}
