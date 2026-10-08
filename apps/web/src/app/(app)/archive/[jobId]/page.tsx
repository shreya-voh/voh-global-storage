"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { UploadQueue } from "@/components/UploadQueue";
import { Badge, Button, Card, ErrorBox, Field, Input, Notice, PageTitle, Pager, ProgressBar, Spinner } from "@/components/ui";
import { errorText, gs, gsText } from "@/lib/api";
import { buildChecklist } from "@/lib/archive/checklist";
import { ITEM_TONE, JOB_LABEL, JOB_TONE } from "@/lib/archive/labels";
import { recallFiles, rememberFiles } from "@/lib/archive/store";
import { formatBytes, formatDate } from "@/lib/format";
import type { ArchiveItem, ArchiveJob, Page } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { usePaged } from "@/lib/usePaged";
import { uploads, useUploads } from "@/lib/upload/manager";

export default function JobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = use(params);
  const autoStart = useSearchParams().get("start") === "1";
  const job = useApi<ArchiveJob>(`/archive-jobs/${jobId}`);
  const [filter, setFilter] = useState("");
  const items = usePaged<ArchiveItem>(`/archive-jobs/${jobId}/items?limit=50${filter ? `&status=${filter}` : ""}`);
  const all = useUploads();
  const mine = all.filter((u) => u.archive?.jobId === jobId);
  const running = mine.some((u) => ["queued", "starting", "uploading", "finishing"].includes(u.status));
  const doneCount = mine.filter((u) => u.status === "done").length;

  const [msg, setMsg] = useState<{ tone: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const j = job.data;

  // While uploads run (and when one more finishes), refresh the numbers.
  const reloadJob = job.reload;
  const reloadItems = items.reload;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => reloadJob(), 4000);
    return () => clearInterval(t);
  }, [running, reloadJob]);
  useEffect(() => {
    reloadJob();
    reloadItems();
  }, [doneCount, running, reloadJob, reloadItems]);

  /** Queue every file that is not verified yet and that we have on this computer. */
  const startUploads = useCallback(
    async (local: Map<string, File>) => {
      setMsg(null);
      try {
        let cursor: string | null = null;
        const todo: { id: string; relativePath: string; sizeBytes: string }[] = [];
        do {
          const page: Page<ArchiveItem> = await gs(`/archive-jobs/${jobId}/items?limit=100${cursor ? `&cursor=${cursor}` : ""}`);
          for (const it of page.items) if (it.status !== "VERIFIED" && it.status !== "SKIPPED") todo.push(it);
          cursor = page.nextCursor;
        } while (cursor);

        const queued = new Set(uploads.getSnapshot().filter((u) => u.archive?.jobId === jobId && !["done", "cancelled"].includes(u.status)).map((u) => u.archive!.itemId));
        const requests = [];
        let missing = 0;
        let changed = 0;
        for (const it of todo) {
          if (queued.has(it.id)) continue;
          const file = local.get(it.relativePath);
          if (!file) { missing++; continue; }
          if (String(file.size) !== it.sizeBytes) { changed++; continue; }
          const slash = it.relativePath.lastIndexOf("/");
          requests.push({ file, folderId: j?.folder.id ?? null, dirPath: slash === -1 ? "" : it.relativePath.slice(0, slash), archive: { jobId, itemId: it.id } });
        }
        uploads.add(requests);
        if (missing || changed) {
          setMsg({ tone: "warn", text: `${requests.length} files started. ${missing ? `${missing} not found in the folder you chose. ` : ""}${changed ? `${changed} have a different size than before (they changed on your computer) and were skipped.` : ""}` });
        } else if (requests.length === 0 && queued.size === 0) {
          setMsg({ tone: "ok", text: "Nothing left to upload." });
        }
      } catch (e) {
        setMsg({ tone: "bad", text: errorText(e) });
      }
    },
    [jobId, j?.folder.id]
  );

  // Coming from the "new archive" page: the files are in memory, so start right away.
  useEffect(() => {
    if (!autoStart || started.current || !j) return;
    const local = recallFiles(jobId);
    if (!local) return;
    started.current = true;
    void startUploads(local);
  }, [autoStart, j, jobId, startUploads]);

  function onFolder(files: FileList | null) {
    const r = buildChecklist(Array.from(files ?? []));
    const map = new Map(r.entries.map((e) => [e.relativePath, e.file]));
    rememberFiles(jobId, r.entries);
    void startUploads(map);
  }

  async function cancelJob() {
    if (!confirm("Cancel this archive job? Files already uploaded stay in the archive, unfinished ones are removed.")) return;
    try {
      for (const u of mine) uploads.cancel(u.id);
      await gs(`/archive-jobs/${jobId}/cancel`, { method: "POST", body: {} });
      job.reload();
      items.reload();
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    }
  }

  async function report() {
    try {
      const csv = await gsText(`/archive-jobs/${jobId}/report?format=csv`);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = `archive-report-${jobId.slice(0, 8)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    }
  }

  async function confirmDone() {
    setBusy(true);
    setMsg(null);
    try {
      await gs(`/archive-jobs/${jobId}/confirm-cleanup`, { method: "POST", body: { typedFolderName: typed, note: note.trim() || undefined } });
      setMsg({ tone: "ok", text: "Done. The archive is complete. You can safely clean up your local copy." });
      job.reload();
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  if (job.loading && !j) return <Spinner />;
  if (job.error || !j) return <ErrorBox message={job.error ?? "Job not found"} onRetry={job.reload} />;

  const pct = j.totalItems ? (j.verifiedItems / j.totalItems) * 100 : 0;
  const open = j.status === "PREPARING" || j.status === "IN_PROGRESS" || j.status === "FAILED";
  const canContinue = open && !running && j.verifiedItems < j.totalItems;

  return (
    <>
      <p className="mb-2 text-sm text-muted"><Link href="/archive" className="hover:underline">Archive</Link> / {j.localFolderName}</p>
      <PageTitle
        title={j.folder.path}
        sub={`From your folder "${j.localFolderName}" · started by ${j.startedBy.displayName} on ${formatDate(j.createdAt)}`}
        right={<Badge tone={JOB_TONE[j.status]}>{JOB_LABEL[j.status]}</Badge>}
      />
      {msg ? <div className="mb-4"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}

      <Card className="mb-4 space-y-2">
        <div className="flex justify-between text-sm">
          <span>{j.verifiedItems.toLocaleString()} of {j.totalItems.toLocaleString()} files verified</span>
          <span className="text-muted">{formatBytes(j.totalBytes)}</span>
        </div>
        <ProgressBar value={pct} tone={j.status === "FAILED" ? "bad" : "brand"} />
        {j.failedItems > 0 ? <p className="text-sm text-bad">{j.failedItems} file(s) failed. Use “Continue” to try them again.</p> : null}
        <div className="flex flex-wrap gap-2 pt-2">
          {canContinue ? (
            <label className="cursor-pointer rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-brand-ink hover:opacity-90">
              {recallFiles(jobId) ? "Continue uploading (choose the same folder)" : "Choose the folder again to continue"}
              <input type="file" multiple className="hidden" {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(e) => onFolder(e.target.files)} />
            </label>
          ) : null}
          {open ? <Button onClick={cancelJob}>Cancel job</Button> : null}
          <Button onClick={report}>Download report (CSV)</Button>
        </div>
        {running ? <p className="text-xs text-muted">Keep this tab open. If it closes, come back and choose the same folder; finished files are not sent again.</p> : null}
      </Card>

      {j.status === "VERIFIED" ? (
        <Card className="mb-4 space-y-3">
          <h2 className="font-medium">All files are verified</h2>
          <p className="text-sm text-muted">
            Every file in the archive has the same size as on your computer and passed the checksum test. Download the report for your records.
            When you confirm below, the archive is marked as complete. This system never deletes your local files or SharePoint; you do that yourself, only if you want to.
          </p>
          <Field label={`Type the folder name to confirm: ${j.localFolderName}`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          <Field label="Note (optional)">
            <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button variant="primary" disabled={busy || typed.trim() !== j.localFolderName} onClick={confirmDone}>
            {busy ? "Saving…" : "Confirm archive complete"}
          </Button>
        </Card>
      ) : null}
      {j.status === "COMPLETED" ? <div className="mb-4"><Notice tone="ok">Completed {formatDate(j.cleanupConfirmedAt, true)}.</Notice></div> : null}

      {mine.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 font-medium">Uploading now</h2>
          <UploadQueue filter={(u) => u.archive?.jobId === jobId} />
        </section>
      ) : null}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Files</h2>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded-lg border bg-card px-2 py-1 text-sm">
            <option value="">All</option>
            {["PENDING", "UPLOADING", "UPLOADED", "VERIFIED", "FAILED"].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
          </select>
        </div>
        {items.error ? <ErrorBox message={items.error} onRetry={items.reload} /> : null}
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted">
              <tr><th className="px-3 py-2">File</th><th className="px-3 py-2 text-right">Size</th><th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody>
              {items.items.map((it) => (
                <tr key={it.id} className="border-b last:border-0">
                  <td className="max-w-lg truncate px-3 py-2" title={it.relativePath}>{it.relativePath}{it.failureReason ? <div className="text-xs text-bad">{it.failureReason}</div> : null}</td>
                  <td className="px-3 py-2 text-right">{formatBytes(it.sizeBytes)}</td>
                  <td className="px-3 py-2"><Badge tone={ITEM_TONE[it.status]}>{it.status.toLowerCase()}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager hasMore={items.hasMore} loading={items.loading} onMore={items.more} />
      </section>
    </>
  );
}
