/** A value a screen can watch. */
export interface Store<T> { get(): T; subscribe(changed: () => void): () => void }

export function createStore<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    get: () => now,
    set(next) { now = next; for (const l of [...all]) l(); },
    subscribe(l) { all.add(l); return () => { all.delete(l); }; },
  };
}
