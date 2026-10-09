"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, gs } from "./api";
import type { Page } from "./types";

/** A list with "Show more". `path` must already hold its filters (for example "/files?q=abc"). Pass null to wait. */
export function usePaged<T>(path: string | null) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor: string | null, replace: boolean) => {
      if (path === null) return;
      const mine = ++latest.current;
      setLoading(true);
      setError(null);
      try {
        const sep = path.includes("?") ? "&" : "?";
        const page = await gs<Page<T>>(cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path);
        if (latest.current !== mine) return;
        setItems((old) => (replace ? page.items : [...old, ...page.items]));
        setNext(page.nextCursor);
      } catch (e) {
        if (latest.current === mine) setError(errorText(e));
      } finally {
        if (latest.current === mine) setLoading(false);
      }
    },
    [path]
  );

  useEffect(() => {
    if (path === null) {
      setItems([]);
      setNext(null);
      setLoading(false);
      return;
    }
    void load(null, true);
  }, [path, tick, load]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const more = useCallback(() => void load(next, false), [load, next]);

  return {
    items,
    loading,
    error,
    hasMore: next !== null,
    more,
    reload,
  };
}
