/** A File that stands for a file of this computer: its place is known, so its bytes need not pass through the window. */
const places = new WeakMap<Blob, string>();
export const standsFor = <T extends Blob>(file: T, path: string): T => {
  places.set(file, path);
  return file;
};
export const placeOf = (file: Blob): string | undefined => places.get(file);
