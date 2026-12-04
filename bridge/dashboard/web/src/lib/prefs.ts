import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/** A boolean the browser remembers across opens — modal maximize state, and
 *  whatever the next modal needs. Same shape as useState, so a modal opts in by
 *  swapping the call. */
export function useStickyFlag(key: string): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, on ? "1" : "0"); } catch { /* ignore */ }
  }, [key, on]);
  return [on, setOn];
}

/** A string the browser remembers — which lesson you were reading, and whatever
 *  the next panel needs to survive being unmounted. */
export function useStickyStr(key: string, initial = ""): [string, Dispatch<SetStateAction<string>>] {
  const [s, setS] = useState(() => {
    try { return localStorage.getItem(key) ?? initial; } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, s); } catch { /* ignore */ }
  }, [key, s]);
  return [s, setS];
}

/** A set of ids the browser remembers — starred sessions, lessons already read. */
export function useStickySet(key: string): [Set<string>, Dispatch<SetStateAction<Set<string>>>] {
  const [set, setSet] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(key) || "[]") as string[]); }
    catch { return new Set(); }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify([...set])); } catch { /* ignore */ }
  }, [key, set]);
  return [set, setSet];
}

/** A small JSON object the browser remembers — the study ladder, and whatever
 *  the next panel needs beyond a flag or a set. */
export function useStickyObj<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [obj, setObj] = useState<T>(() => {
    try { return { ...initial, ...JSON.parse(localStorage.getItem(key) || "{}") }; }
    catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ }
  }, [key, obj]);
  return [obj, setObj];
}

/** Sessions you starred (★) to the top of the lists. Call it once (App owns it)
 *  and hand the pair down — the sessions panel and the context menu have to
 *  toggle the same set, so two copies of this state would drift. The storage
 *  key still says pins: ★ was called a pin before tabs took the word, and a new
 *  key would lose everyone's stars. */
export function useSessionStars(): [Set<string>, (id: string) => void] {
  const [stars, setStars] = useStickySet("hud-session-pins");
  const toggle = (id: string) => setStars((p) => {
    const next = new Set(p);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return [stars, toggle];
}
