/** The address in a piece of text, when the text is an address and nothing else. */
export function asLink(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const full = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+\//.test(t) ? `https://${t}` : null;
  if (!full) return null;
  try {
    return new URL(full).toString();
  } catch {
    return null;
  }
}
