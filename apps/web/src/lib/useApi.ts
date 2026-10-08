"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, gs } from "./api";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** Ask the API again (for example after the user changed something). */
  reload: () => void;
  setData: (v: T | null) => void;
}

/** Loads `path` from the API. Pass null to wait (for example until a choice is made). */
export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(path !== null);
  const [tick, setTick] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (path === null) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    gs<T>(path)
      .then((d) => {
        if (latest.current === mine) setData(d);
      })
      .catch((e) => {
        if (latest.current === mine) setError(errorText(e));
      })
      .finally(() => {
        if (latest.current === mine) setLoading(false);
      });
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
