/**
 * A piece of the page that did not arrive. It happens when NEXUS is updated while a phone or a
 * browser still shows the page of before: the old page asks for files that are not there any more.
 * Reading the page again brings the new ones; once is enough, so it never goes round in circles.
 */
const STAMP = 'nexus.piece.again';

export const isMissing = (e: unknown) => /dynamically imported module|importing a module script|module script failed|loading chunk/i.test(e instanceof Error ? e.message : String(e));

/** Reads the whole page again, unless that was done a moment ago. The answer says if it is under way. */
export function readAgain(): boolean {
  try {
    const last = Number(sessionStorage.getItem(STAMP) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(STAMP, String(Date.now()));
  } catch {
    return false; // without a memory it could go on for ever
  }
  window.location.reload();
  return true;
}
