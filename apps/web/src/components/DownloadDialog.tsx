"use client";

import { useState } from "react";
import { errorText, gs } from "@/lib/api";
import { formatBytes, formatDate, formatUsd } from "@/lib/format";
import type { DownloadDto, FileRow } from "@/lib/types";
import { Button, Modal, Notice } from "./ui";

/**
 * Download in two steps (technical document, Section 13):
 *  1. We show the size and the estimated retrieval cost.
 *  2. Only after the person accepts, the API gives a signed link that works for 60 minutes.
 */
export function DownloadDialog({ file, onClose }: { file: Pick<FileRow, "id" | "fileName" | "sizeBytes">; onClose: () => void }) {
  const [dl, setDl] = useState<DownloadDto | null>(null);
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setErr(null);
    try {
      return await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    run(async () => {
      const d = await gs<DownloadDto>(`/files/${file.id}/downloads`, { method: "POST", body: purpose.trim() ? { purpose: purpose.trim() } : {} });
      setDl(d);
    });

  const confirmIt = () =>
    run(async () => {
      if (!dl) return;
      setDl(await gs<DownloadDto>(`/downloads/${dl.requestId}/confirm`, { method: "POST", body: { acceptEstimate: true } }));
    });

  const cancel = async () => {
    if (dl && dl.status !== "URL_ISSUED") await gs(`/downloads/${dl.requestId}/cancel`, { method: "POST", body: {} }).catch(() => undefined);
    onClose();
  };

  return (
    <Modal title="Download" onClose={cancel}>
      <p className="text-sm">
        <b>{file.fileName}</b> · {formatBytes(file.sizeBytes)}
      </p>
      {err ? (
        <div className="mt-3">
          <Notice tone="bad">{err}</Notice>
        </div>
      ) : null}

      {!dl ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted">You will see the estimated cost first. Nothing is downloaded until you agree.</p>
          <input
            className="w-full rounded-lg border bg-card px-3 py-2 text-sm"
            placeholder="Why do you need it? (optional)"
            value={purpose}
            maxLength={300}
            onChange={(e) => setPurpose(e.target.value)}
          />
          <div className="flex gap-2">
            <Button variant="primary" disabled={busy} onClick={start}>
              {busy ? "Checking…" : "Check cost"}
            </Button>
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}

      {dl && dl.status !== "URL_ISSUED" ? (
        <div className="mt-4 space-y-3">
          <Notice tone={dl.strongWarning ? "warn" : "info"}>
            {dl.estimate.totalUsd === 0 ? (
              <>This file is in normal storage. There is no retrieval fee.</>
            ) : (
              <>
                Estimated cost: <b>{formatUsd(dl.estimate.totalUsd)}</b> (retrieval {formatUsd(dl.estimate.retrievalUsd)} + data transfer {formatUsd(dl.estimate.transferUsd)}).
              </>
            )}
            {dl.strongWarning ? <> This is a big download. Please be sure you need it.</> : null}
          </Notice>
          <div className="flex gap-2">
            <Button variant="primary" disabled={busy} onClick={confirmIt}>
              {busy ? "Preparing…" : dl.requiresConfirm ? "I accept the cost — get link" : "Get link"}
            </Button>
            <Button onClick={cancel}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {dl?.status === "URL_ISSUED" && dl.url ? (
        <div className="mt-4 space-y-3">
          <Notice tone="ok">Your link is ready. It works until {formatDate(dl.expiresAt, true)}. Do not share it.</Notice>
          <div className="flex gap-2">
            <a href={dl.url} className="rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-brand-ink hover:opacity-90">
              Download now
            </a>
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
