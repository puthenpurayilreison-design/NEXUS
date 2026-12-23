/** The text of a file in whatever alphabet it was saved: UTF-8, UTF-16, or the one of old Windows, which Excel still writes. Read as
 *  UTF-8 an accent there becomes "�": in a list of passwords that is a password lost. */
export async function textOf(file: Blob): Promise<string> {
  const b = new Uint8Array(await file.arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}
