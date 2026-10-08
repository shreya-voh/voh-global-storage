"use client";

import { useSyncExternalStore } from "react";
import { ApiError, errorText, gs } from "../api";
import type { UploadStartResult, UploadStatusResult } from "../types";
import { sha256Base64 } from "./hash";
import { MAX_ATTEMPTS, PART_CONCURRENCY, SINGLE_UPLOAD_MAX, backoffMs, isRetryable, partBounds, partSizeOf, partsToSend, speedFrom } from "./plan";

/**
 * The upload engine (technical document, Section 12).
 *  - The file bytes go STRAIGHT from this browser to S3, with signed links from our API. They never pass the API.
 *  - Big files are cut into parts (64 MiB), 4 parts at a time, each with its own SHA-256 checksum that S3 verifies.
 *  - A failed part is tried again (up to 5 times, waiting longer each time, with a fresh signed link).
 *  - Resume: the same file started again continues; only the parts S3 does not have yet are sent.
 *  - The queue lives outside the pages, so uploads keep running while the person moves around the website.
 *    Closing or reloading the tab stops them; choosing the same file again resumes.
 */

export type UploadStatus = "queued" | "starting" | "uploading" | "finishing" | "paused" | "done" | "failed" | "cancelled";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  /** Where it goes: a folder (null = top level) and extra folders below it, for example "Day 1/Camera A". */
  folderId: string | null;
  dirPath: string;
  status: UploadStatus;
  bytesDone: number;
  partsDone: number;
  totalParts: number;
  /** Bytes per second. */
  speed: number;
  error?: string;
  uploadId?: string;
  fileId?: string;
  resumed?: boolean;
  /** Set when this upload is one file of an archive job. */
  archive?: { jobId: string; itemId: string };
}

export interface AddRequest {
  file: File;
  folderId: string | null;
  dirPath: string;
  archive?: { jobId: string; itemId: string };
}

const ACTIVE: UploadStatus[] = ["starting", "uploading", "finishing"];
const MAX_FILES_AT_ONCE = 2;

class PutError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** One signed PUT with progress. Rejects with PutError, or AbortError when aborted. */
function putXhr(url: string, headers: Record<string, string>, body: Blob, signal: AbortSignal, onProgress: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.timeout = 5 * 60 * 1000; // a part that cannot finish in 5 minutes is tried again
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new PutError(xhr.status, `Storage answered ${xhr.status}. ${xhr.responseText.replace(/\s+/g, " ").slice(0, 160)}`)));
    xhr.onerror = () => reject(new PutError(0, "The network connection failed"));
    xhr.ontimeout = () => reject(new PutError(0, "The network was too slow"));
    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
    xhr.send(body);
  });
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

class UploadManager {
  private items: UploadItem[] = [];
  private files = new Map<string, File>();
  private controllers = new Map<string, AbortController>();
  private listeners = new Set<() => void>();
  private lastEmit = 0;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  private counter = 0;

  // ───── subscription (used by useUploads) ─────
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.items;

  private emit(throttled = false) {
    if (throttled) {
      const wait = 250 - (Date.now() - this.lastEmit);
      if (wait > 0) {
        if (!this.emitTimer) this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit(); }, wait);
        return;
      }
    }
    this.lastEmit = Date.now();
    this.listeners.forEach((l) => l());
  }

  private patch(id: string, p: Partial<UploadItem>, throttled = false) {
    this.items = this.items.map((i) => (i.id === id ? { ...i, ...p } : i));
    this.emit(throttled);
  }

  private get(id: string) {
    return this.items.find((i) => i.id === id);
  }

  // ───── what the pages call ─────
  add(requests: AddRequest[]): string[] {
    const ids: string[] = [];
    for (const r of requests) {
      const id = `up-${Date.now()}-${++this.counter}`;
      this.files.set(id, r.file);
      this.items = [
        ...this.items,
        { id, name: r.file.name, size: r.file.size, folderId: r.folderId, dirPath: r.dirPath, status: "queued", bytesDone: 0, partsDone: 0, totalParts: 0, speed: 0, archive: r.archive },
      ];
      ids.push(id);
    }
    this.emit();
    this.pump();
    return ids;
  }

  pause(id: string) {
    const item = this.get(id);
    if (!item || !ACTIVE.includes(item.status)) return;
    this.patch(id, { status: "paused", speed: 0 });
    this.controllers.get(id)?.abort();
  }

  /** Also used to try a failed upload again. */
  resume(id: string) {
    const item = this.get(id);
    if (!item || (item.status !== "paused" && item.status !== "failed")) return;
    this.patch(id, { status: "queued", error: undefined });
    this.pump();
  }

  cancel(id: string) {
    const item = this.get(id);
    if (!item || item.status === "done" || item.status === "cancelled") return;
    const uploadId = item.uploadId;
    this.patch(id, { status: "cancelled", speed: 0 });
    this.controllers.get(id)?.abort();
    this.files.delete(id);
    // Free the S3 upload and the file name. Safe to ignore a failure: the 7-day cleanup removes leftovers.
    if (uploadId) void gs(`/uploads/${uploadId}`, { method: "DELETE" }).catch(() => undefined);
  }

  remove(id: string) {
    const item = this.get(id);
    if (!item || ACTIVE.includes(item.status)) return;
    this.items = this.items.filter((i) => i.id !== id);
    this.files.delete(id);
    this.emit();
  }

  clearFinished() {
    const keep = this.items.filter((i) => !["done", "cancelled"].includes(i.status));
    for (const i of this.items) if (!keep.includes(i)) this.files.delete(i.id);
    this.items = keep;
    this.emit();
  }

  // ───── the queue ─────
  private pump() {
    const running = this.items.filter((i) => ACTIVE.includes(i.status)).length;
    const room = MAX_FILES_AT_ONCE - running;
    if (room <= 0) return;
    this.items.filter((i) => i.status === "queued").slice(0, room).forEach((i) => void this.run(i.id));
    this.guards();
  }

  /** Keep the screen awake while uploading, and warn before the tab is closed. */
  private guards() {
    if (typeof window === "undefined") return;
    const active = this.items.some((i) => ACTIVE.includes(i.status));
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    if (active && !this.wakeLock && nav.wakeLock) {
      nav.wakeLock.request("screen").then((l) => (this.wakeLock = l)).catch(() => undefined);
    }
    if (!active && this.wakeLock) {
      void this.wakeLock.release().catch(() => undefined);
      this.wakeLock = null;
    }
    window.onbeforeunload = active ? (e) => { e.preventDefault(); return ""; } : null;
  }

  // ───── one upload ─────
  private async run(id: string) {
    const file = this.files.get(id);
    const item = this.get(id);
    if (!file || !item) return;
    const ctrl = new AbortController();
    this.controllers.set(id, ctrl);
    this.patch(id, { status: "starting", error: undefined });

    try {
      const started = await this.start(item, file, ctrl.signal);
      this.patch(id, { uploadId: started.uploadId, fileId: started.fileId, resumed: started.resumed, totalParts: started.totalParts ?? 1, status: "uploading" });

      if (started.mode === "SINGLE") await this.single(id, file, started, ctrl.signal);
      else await this.multipart(id, file, started, ctrl.signal);

      this.patch(id, { status: "finishing", speed: 0 });
      await gs(`/uploads/${started.uploadId}/complete`, { method: "POST", body: {}, signal: ctrl.signal });

      if (item.archive) {
        // The archive also proves that the local file did not change while it was being uploaded.
        const v = await gs<{ status: string; reasons: string[] }>(`/archive-jobs/${item.archive.jobId}/items/${item.archive.itemId}/verify`, {
          method: "POST",
          body: { localSizeAfter: file.size, localLastModifiedAfter: file.lastModified },
          signal: ctrl.signal,
        });
        if (v.status !== "VERIFIED") throw new Error(v.reasons.join(". ") || "The file could not be verified");
      }
      this.patch(id, { status: "done", bytesDone: file.size, partsDone: this.get(id)?.totalParts ?? 1, speed: 0 });
    } catch (e) {
      // Paused or cancelled by the person: the status is already set.
      if (ctrl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
      this.patch(id, { status: "failed", error: errorText(e), speed: 0 });
    } finally {
      this.controllers.delete(id);
      this.pump();
      this.guards();
    }
  }

  private async start(item: UploadItem, file: File, signal: AbortSignal): Promise<UploadStartResult> {
    // Small files are uploaded in one piece and carry a checksum of the whole file.
    const checksumSha256 = file.size <= SINGLE_UPLOAD_MAX ? await sha256Base64(file) : undefined;
    if (item.archive) {
      return gs<UploadStartResult>(`/archive-jobs/${item.archive.jobId}/items/${item.archive.itemId}/upload`, { method: "POST", body: { checksumSha256 }, signal });
    }
    return gs<UploadStartResult>("/uploads", {
      method: "POST",
      body: {
        folderId: item.folderId,
        dirPath: item.dirPath,
        fileName: file.name,
        sizeBytes: file.size,
        contentType: file.type || "application/octet-stream",
        lastModified: file.lastModified,
        checksumSha256,
      },
      signal,
    });
  }

  /** Several tries with a longer wait each time. A new signed link is asked for before every try. */
  private async putWithRetry(sign: () => Promise<{ url: string; headers: Record<string, string> }>, body: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) {
    for (let attempt = 1; ; attempt++) {
      const signed = await sign();
      try {
        await putXhr(signed.url, signed.headers, body, signal, onProgress);
        return;
      } catch (e) {
        if (signal.aborted || (e instanceof DOMException && e.name === "AbortError")) throw e;
        const status = e instanceof PutError ? e.status : 0;
        onProgress(0);
        if (attempt >= MAX_ATTEMPTS || !isRetryable(status)) throw e;
        await sleep(backoffMs(attempt), signal);
      }
    }
  }

  private async single(id: string, file: File, started: UploadStartResult, signal: AbortSignal) {
    const samples: [number, number][] = [];
    await this.putWithRetry(
      async () => {
        // First try: the link we already have. After a failure: a fresh one (the upload is "resumed").
        if (started.put) {
          const p = started.put;
          started = { ...started, put: undefined };
          return p;
        }
        const again = await this.start(this.get(id)!, file, signal);
        if (!again.put) throw new ApiError(500, "The storage service did not give an upload link");
        return again.put;
      },
      file,
      signal,
      (loaded) => {
        const now = Date.now();
        samples.push([now, loaded]);
        this.patch(id, { bytesDone: loaded, speed: speedFrom(samples, now) }, true);
      }
    );
  }

  private async multipart(id: string, file: File, started: UploadStartResult, signal: AbortSignal) {
    const partSize = started.partSizeBytes!;
    const total = started.totalParts!;
    const uploadId = started.uploadId;

    // What does S3 already have? (This is what makes resume work.)
    const status = await gs<UploadStatusResult>(`/uploads/${uploadId}`, { signal });
    const valid = new Set(status.parts.filter((p) => p.size === partSizeOf(p.partNumber, partSize, file.size)).map((p) => p.partNumber));
    let confirmed = 0;
    for (const n of valid) confirmed += partSizeOf(n, partSize, file.size);
    const todo = partsToSend(total, valid);
    const inflight = new Map<number, number>();
    const samples: [number, number][] = [];
    let partsDone = valid.size;

    const report = () => {
      const now = Date.now();
      let bytes = confirmed;
      for (const v of inflight.values()) bytes += v;
      samples.push([now, bytes]);
      if (samples.length > 200) samples.splice(0, samples.length - 200);
      this.patch(id, { bytesDone: bytes, partsDone, speed: speedFrom(samples, now) }, true);
    };
    report();

    // If one part gives up for good, stop the other workers too.
    const inner = new AbortController();
    const stopAll = () => inner.abort();
    signal.addEventListener("abort", stopAll, { once: true });

    const worker = async () => {
      while (todo.length > 0 && !inner.signal.aborted) {
        const n = todo.shift()!;
        const { start, end } = partBounds(n, partSize, file.size);
        const blob = file.slice(start, end);
        const checksum = await sha256Base64(blob);
        await this.putWithRetry(
          async () => {
            const r = await gs<{ urls: { url: string; headers: Record<string, string> }[] }>(`/uploads/${uploadId}/parts`, {
              method: "POST",
              body: { parts: [{ partNumber: n, checksumSha256: checksum }] },
              signal: inner.signal,
            });
            return r.urls[0]!;
          },
          blob,
          inner.signal,
          (loaded) => {
            inflight.set(n, loaded);
            report();
          }
        );
        inflight.delete(n);
        confirmed += end - start;
        partsDone++;
        report();
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, todo.length) }, () => worker().catch((e) => { stopAll(); throw e; })));
    } finally {
      signal.removeEventListener("abort", stopAll);
    }
  }
}

export const uploads = new UploadManager();

const EMPTY: UploadItem[] = [];
/** The current upload queue, live. */
export function useUploads(): UploadItem[] {
  return useSyncExternalStore(uploads.subscribe, uploads.getSnapshot, () => EMPTY);
}
