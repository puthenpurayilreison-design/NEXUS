/** Asks the engine again and again while something goes on. */

/**
 * One question at a time, and nothing after the end. A timer that asks every so often has two answers under way when the
 * computer is busy: the end was told twice, or an older answer came after it and the page went on waiting for ever.
 * Gives back how to stop. An answer that does not come is asked for again.
 */
export function poll<T>(every: number, ask: () => Promise<T>, tell: (answer: T) => void): () => void {
  let on = true, timer = 0;
  const wait = () => { timer = window.setTimeout(() => void look(), every); };
  const look = async () => {
    try {
      const answer = await ask();
      if (on) tell(answer);
    } catch {
      // The next question will tell.
    }
    if (on) wait();
  };
  wait();
  return () => {
    on = false;
    window.clearTimeout(timer);
  };
}

/**
 * A reading that several things ask for. Asked for while it is under way it is done once more, and all of them wait for that:
 * the answer on its way may be from before what was just pressed.
 */
export function oneMore(read: () => Promise<void>): () => Promise<void> {
  let run: Promise<void> | null = null, more = false;
  return () => {
    more = run !== null;
    run ??= (async () => {
      do {
        more = false;
        await read();
      } while (more);
      run = null;
    })();
    return run;
  };
}
