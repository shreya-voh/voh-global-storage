"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FolderPicker } from "@/components/FolderPicker";
import { Button, Card, Notice, PageTitle } from "@/components/ui";
import { errorText, gs } from "@/lib/api";
import { buildChecklist, chunk, totalBytes, type LocalEntry } from "@/lib/archive/checklist";
import { rememberFiles } from "@/lib/archive/store";
import { formatBytes } from "@/lib/format";
import type { ArchiveJob, Crumb } from "@/lib/types";

export default function NewArchive() {
  const router = useRouter();
  const [dest, setDest] = useState<{ id: string | null; path: Crumb[] }>({ id: null, path: [] });
  const [picking, setPicking] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [err, setErr] = useState<string | null>(null);

  function onFolder(files: FileList | null) {
    const r = buildChecklist(Array.from(files ?? []));
    setFolderName(r.folderName);
    setEntries(r.entries);
    setSkipped(r.skipped);
  }

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      setStep("Creating the archive job…");
      const job = await gs<{ jobId: string }>("/archive-jobs", {
        method: "POST",
        body: { parentFolderId: dest.id, localFolderName: folderName, itemCount: entries.length, totalBytes: totalBytes(entries) },
      });
      const parts = chunk(entries, 500);
      let rejected = 0;
      for (let i = 0; i < parts.length; i++) {
        setStep(`Saving the checklist… ${i + 1}/${parts.length}`);
        const r = await gs<{ rejected: unknown[] }>(`/archive-jobs/${job.jobId}/items`, {
          method: "POST",
          body: { items: parts[i]!.map((e) => ({ relativePath: e.relativePath, sizeBytes: e.file.size, lastModified: e.file.lastModified })) },
        });
        rejected += r.rejected.length;
      }
      void rejected;
      rememberFiles(job.jobId, entries);
      router.push(`/archive/${job.jobId}?start=1`);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  }

  const where = ["All files", ...dest.path.map((c) => c.name)].join(" / ");

  return (
    <>
      <PageTitle
        title="Archive a folder"
        sub="Upload a finished folder from your computer. Its folders and files are kept exactly as they are. Every file is checked after upload, and you get a report."
      />
      {err ? <div className="mb-4"><Notice tone="bad">{err}</Notice></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-medium">1. Where should it go?</h2>
          <p className="text-sm">{where}</p>
          <Button onClick={() => setPicking(true)}>Choose a folder…</Button>
          <p className="text-xs text-muted">A new folder with the same name as your folder is created there.</p>
        </Card>

        <Card className="space-y-3">
          <h2 className="font-medium">2. The folder on your computer</h2>
          <input
            type="file"
            multiple
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => onFolder(e.target.files)}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:bg-card file:px-3 file:py-2"
          />
          <p className="text-xs text-muted">Your browser will ask to allow reading the folder. Files are only read, never changed or deleted.</p>
          {entries.length > 0 ? (
            <Notice>
              <b>{folderName}</b>: {entries.length.toLocaleString()} files · {formatBytes(totalBytes(entries))}
              {skipped > 0 ? ` · ${skipped} system/temporary files skipped` : ""}
            </Notice>
          ) : null}
        </Card>
      </div>

      {entries.length > 0 ? (
        <Card className="mt-4 space-y-3">
          <h2 className="font-medium">3. Start</h2>
          <p className="text-sm">
            <b>{entries.length.toLocaleString()}</b> files will go to <b>{where} / {folderName}</b>.
          </p>
          <Button variant="primary" disabled={busy} onClick={create}>
            {busy ? step || "Working…" : "Start archiving"}
          </Button>
        </Card>
      ) : null}

      {picking ? (
        <FolderPicker
          title="Archive into…"
          start={dest.id}
          onClose={() => setPicking(false)}
          onPick={(id, path) => {
            setDest({ id, path });
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}
