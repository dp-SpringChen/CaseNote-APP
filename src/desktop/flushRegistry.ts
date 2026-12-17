/**
 * Components with in-progress edits register a flush function here.
 * Before the desktop window closes, the main process asks the renderer to
 * run every flusher and waits for them to finish writing to disk.
 */
type Flusher = () => Promise<void> | void;

const flushers = new Set<Flusher>();

export function registerFlusher(fn: Flusher): () => void {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}

export async function flushAll(): Promise<void> {
  await Promise.allSettled(Array.from(flushers, (fn) => Promise.resolve().then(fn)));
}
