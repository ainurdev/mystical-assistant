/* A value screens can watch (React's useSyncExternalStore). */
export interface Store<T> { get(): T; subscribe(changed: () => void): () => void }

export function createStore<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    get: () => now,
    set(next) { now = next; all.forEach((f) => f()); },
    subscribe(f) { all.add(f); return () => { all.delete(f); }; },
  };
}
