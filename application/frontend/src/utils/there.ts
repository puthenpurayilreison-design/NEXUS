/** Something for an element that is about to come: done as soon as it is on the page. On a slow computer that is later than any time that could be written down. */
export function whenThere(find: () => Element | null | undefined, use: (e: Element) => void, within = 4000): () => void {
  const end = performance.now() + within;
  let off = false;
  const look = () => {
    if (off) return;
    const e = find();
    if (e) use(e);
    else if (performance.now() < end) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return () => {
    off = true;
  };
}
