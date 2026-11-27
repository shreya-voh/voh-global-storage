"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { errorText, gs } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import type { FileRow, Folder, FolderDeleteCheck, FolderDetail, Me } from "@/lib/types";
import { fromDrop, fromInput, type Picked } from "@/lib/upload/collect";
import { uploads, useUploads } from "@/lib/upload/manager";
import { useApi } from "@/lib/useApi";
import { usePaged } from "@/lib/usePaged";
import { FolderPicker } from "./FolderPicker";
import { NameDialog } from "./NameDialog";
import { Button, Empty, ErrorBox, Input, Notice, PageTitle, Pager, Select, Spinner } from "./ui";

type Dialog =
  | { kind: "newFolder" }
  | { kind: "renameFolder"; folder: Folder }
  | { kind: "moveFolder"; folder: Folder }
  | { kind: "renameFile"; file: FileRow }
  | { kind: "moveFile"; file: FileRow };

/**
 * The main screen: the content of one folder (or the top level), like a folder on a PC.
 * New folder, upload files, upload a whole folder (also by dragging it onto the page), rename, move, delete.
 */
export function FolderView({ folderId }: { folderId: string | null }) {
  const router = useRouter();
  const { data: session } = useSession();
  const meId = (session?.user as { id?: string } | undefined)?.id;
  // The founder may delete anything (the API checks this again; this only decides which buttons to show).
  const founder = useApi<Me>("/me").data?.isFounder ?? false;
  const canDeleteFile = (f: FileRow) => founder || f.uploadedById === meId;
  const canDeleteFolder = (f: Folder) => founder || f.createdById === meId;

  const detail = useApi<FolderDetail>(folderId ? `/folders/${folderId}` : null);
  const [sort, setSort] = useState("name");
  const folders = usePaged<Folder>(`/folders?parentId=${folderId ?? "root"}&limit=100`);
  const files = usePaged<FileRow>(`/files?folderId=${folderId ?? "root"}&limit=50&sort=${sort}`);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);

  // When an upload into this page finishes, show the new file.
  const finished = useUploads().filter((u) => u.status === "done" && !u.archive && u.folderId === folderId).length;
  // Only when the NUMBER of finished uploads changes (not on every screen update).
  const reloadFiles = files.reload;
  const reloadFolders = folders.reload;
  const seenFinished = useRef(0);
  useEffect(() => {
    if (finished !== seenFinished.current) {
      seenFinished.current = finished;
      reloadFiles();
      reloadFolders();
    }
  }, [finished, reloadFiles, reloadFolders]);

  function startUploads(picked: Picked[]) {
    if (picked.length === 0) return;
    uploads.add(picked.map((p) => ({ file: p.file, folderId, dirPath: p.dirPath })));
    setMsg({ tone: "ok", text: `${picked.length} file${picked.length > 1 ? "s" : ""} added to the upload list (bottom right).` });
  }

  async function fail<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setMsg(null);
    try {
      return await fn();
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    }
  }

  const refresh = () => {
    folders.reload();
    files.reload();
  };

  // Files ticked with the checkboxes (only files this person may delete can be ticked).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectable = files.items.filter((f) => canDeleteFile(f));
  const picked = selectable.filter((f) => selected.has(f.id));
  const allPicked = selectable.length > 0 && picked.length === selectable.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setSelected(allPicked ? new Set() : new Set(selectable.map((f) => f.id)));
  // A new folder or sort order starts with nothing ticked.
  useEffect(() => setSelected(new Set()), [folderId, sort]);

  const deleteFile = (f: FileRow) =>
    confirm(`Delete "${f.fileName}"?\n\nIt is hidden from everyone. You can bring it back for a limited time.`) &&
    fail(async () => {
      await gs(`/files/${f.id}`, { method: "DELETE" });
      refresh();
    });

  const deleteSelected = () => {
    const n = picked.length;
    if (n === 0) return;
    if (!confirm(`Delete ${n} selected file${n > 1 ? "s" : ""}?\n\nThey are hidden from everyone. They can be brought back for a limited time.`)) return;
    void fail(async () => {
      const r = await gs<{ deleted: number }>("/files/delete-many", { method: "POST", body: { ids: picked.map((f) => f.id) } });
      setSelected(new Set());
      refresh();
      setMsg({ tone: "ok", text: `${r.deleted} file${r.deleted === 1 ? "" : "s"} deleted.` });
    });
  };

  // Ask the server what is inside first, so the warning shows the real numbers.
  const deleteFolder = (f: Folder) =>
    fail(async () => {
      const check = await gs<FolderDeleteCheck>(`/folders/${f.id}/delete-check`);
      if (!check.canDelete) {
        setMsg({ tone: "bad", text: check.reason ?? "This folder cannot be deleted." });
        return;
      }
      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
      const empty = check.fileCount === 0 && check.folderCount === 0;
      const text = empty
        ? `Delete the empty folder "${f.name}"?`
        : `Are you sure you want to delete the folder "${f.name}"?\n\n` +
          `It has ${plural(check.fileCount, "file")} and ${plural(check.folderCount, "sub-folder")} inside. ` +
          `Everything inside will be deleted too.` +
          (check.othersCount > 0 ? `\n\n${plural(check.othersCount, "item")} inside ${check.othersCount === 1 ? "was" : "were"} added by other people.` : "") +
          `\n\nDeleted files can be brought back for a limited time, but they come back under "All files", not in this folder.`;
      if (!confirm(text)) return;
      await gs(`/folders/${f.id}`, { method: "DELETE" });
      refresh();
      setMsg({ tone: "ok", text: `Folder "${f.name}" deleted.` });
    });

  const title = detail.data?.name ?? "All files";
  const path = detail.data?.path ?? [];
  const parentHref = path.length > 1 ? `/folder/${path[path.length - 2]!.id}` : "/";

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragging(false);
        startUploads(await fromDrop(e.dataTransfer));
      }}
      className={dragging ? "rounded-xl outline-2 outline-dashed outline-brand" : ""}
    >
      <div className="mb-2 flex flex-wrap items-center gap-1 text-sm text-muted">
        <Link href="/" className="hover:underline">All files</Link>
        {path.map((c, i) => (
          <span key={c.id} className="flex items-center gap-1">
            /{" "}
            {i === path.length - 1 ? <span className="text-ink">{c.name}</span> : <Link href={`/folder/${c.id}`} className="hover:underline">{c.name}</Link>}
          </span>
        ))}
      </div>

      <PageTitle
        title={title}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setDialog({ kind: "newFolder" })}>New folder</Button>
            <Button variant="primary" onClick={() => fileInput.current?.click()}>Upload files</Button>
            <Button onClick={() => dirInput.current?.click()}>Upload a folder</Button>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => { startUploads(fromInput(e.target.files ?? [])); e.target.value = ""; }} />
            <input ref={dirInput} type="file" multiple hidden {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(e) => { startUploads(fromInput(e.target.files ?? [])); e.target.value = ""; }} />
          </div>
        }
      />

      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (search.trim()) router.push(`/search?q=${encodeURIComponent(search.trim())}`);
        }}
      >
        <div className="min-w-48 flex-1"><Input placeholder="Search all files by name or tag…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="w-44">
          <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort files">
            <option value="name">Name A–Z</option>
            <option value="-name">Name Z–A</option>
            <option value="-date">Newest first</option>
            <option value="date">Oldest first</option>
            <option value="-size">Biggest first</option>
            <option value="size">Smallest first</option>
          </Select>
        </div>
      </form>

      {msg ? <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}
      {detail.error ? <ErrorBox message={detail.error} onRetry={detail.reload} /> : null}
      {folders.error ? <ErrorBox message={folders.error} onRetry={folders.reload} /> : null}
      {files.error ? <ErrorBox message={files.error} onRetry={files.reload} /> : null}

      {(folders.loading && folders.items.length === 0) || (files.loading && files.items.length === 0) ? (
        <Spinner />
      ) : folders.items.length === 0 && files.items.length === 0 ? (
        <Empty>
          This folder is empty. Drag files or folders here, or use “Upload files” / “New folder”.
          {folderId ? <> <Link href={parentHref} className="text-brand underline">Go up</Link></> : null}
        </Empty>
      ) : (
        <>
        {picked.length > 0 ? (
          <div className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
            <span className="font-medium">{picked.length} file{picked.length > 1 ? "s" : ""} selected</span>
            <Button variant="danger" onClick={deleteSelected}>Delete selected</Button>
            <button className="text-brand hover:underline" onClick={() => setSelected(new Set())}>Clear selection</button>
          </div>
        ) : null}
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted">
              <tr>
                <th className="w-8 px-3 py-2">
                  {selectable.length > 0 ? (
                    <input type="checkbox" aria-label="Select all files" checked={allPicked} onChange={toggleAll} />
                  ) : null}
                </th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2 text-right">Size / items</th>
                <th className="px-3 py-2">Added</th>
                <th className="px-3 py-2">By</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {folders.items.map((f) => (
                <tr key={f.id} className="border-b last:border-0 hover:bg-line/30">
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2">
                    <Link href={`/folder/${f.id}`} className="font-medium hover:underline"><span aria-hidden>📁 </span>{f.name}</Link>
                  </td>
                  <td className="px-3 py-2 text-right text-muted">{f.folderCount ?? 0} folders · {f.fileCount ?? 0} files</td>
                  <td className="px-3 py-2">{formatDate(f.createdAt)}</td>
                  <td className="px-3 py-2">{f.createdBy.displayName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {canDeleteFolder(f) ? (
                      <span className="space-x-2">
                        {f.createdById === meId ? (
                          <>
                            <button className="text-brand hover:underline" onClick={() => setDialog({ kind: "renameFolder", folder: f })}>Rename</button>
                            <button className="text-brand hover:underline" onClick={() => setDialog({ kind: "moveFolder", folder: f })}>Move</button>
                          </>
                        ) : null}
                        <button className="text-bad hover:underline" onClick={() => deleteFolder(f)}>Delete</button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
              {files.items.map((f) => (
                <tr key={f.id} className="border-b last:border-0 hover:bg-line/30">
                  <td className="px-3 py-2">
                    {canDeleteFile(f) ? (
                      <input type="checkbox" aria-label={`Select ${f.fileName}`} checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
                    ) : null}
                  </td>
                  <td className="max-w-md px-3 py-2">
                    <Link href={`/files/${f.id}`} className="font-medium text-brand hover:underline break-words">{f.fileName}</Link>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatBytes(f.sizeBytes)}</td>
                  <td className="px-3 py-2">{formatDate(f.uploadedAt)}</td>
                  <td className="px-3 py-2">{f.uploadedBy.displayName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {canDeleteFile(f) ? (
                      <span className="space-x-2">
                        {f.uploadedById === meId ? (
                          <>
                            <button className="text-brand hover:underline" onClick={() => setDialog({ kind: "renameFile", file: f })}>Rename</button>
                            <button className="text-brand hover:underline" onClick={() => setDialog({ kind: "moveFile", file: f })}>Move</button>
                          </>
                        ) : null}
                        <button className="text-bad hover:underline" onClick={() => deleteFile(f)}>Delete</button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <Pager hasMore={folders.hasMore} loading={folders.loading} onMore={folders.more} />
      <Pager hasMore={files.hasMore} loading={files.loading} onMore={files.more} />

      {dialog?.kind === "newFolder" ? (
        <NameDialog
          title="New folder"
          confirmLabel="Create"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await gs("/folders", { method: "POST", body: { name, parentId: folderId } });
            refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "renameFolder" ? (
        <NameDialog
          title="Rename folder"
          initial={dialog.folder.name}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await gs(`/folders/${dialog.folder.id}`, { method: "PATCH", body: { name } });
            refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "renameFile" ? (
        <NameDialog
          title="Rename file"
          initial={dialog.file.fileName}
          onClose={() => setDialog(null)}
          onSubmit={async (fileName) => {
            await gs(`/files/${dialog.file.id}`, { method: "PATCH", body: { fileName } });
            refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "moveFolder" ? (
        <FolderPicker
          title={`Move “${dialog.folder.name}” to…`}
          confirmLabel="Move here"
          hide={dialog.folder.id}
          start={folderId}
          onClose={() => setDialog(null)}
          onPick={(target) => {
            const f = dialog.folder;
            setDialog(null);
            void fail(async () => {
              await gs(`/folders/${f.id}`, { method: "PATCH", body: { parentId: target } });
              refresh();
            });
          }}
        />
      ) : null}
      {dialog?.kind === "moveFile" ? (
        <FolderPicker
          title={`Move “${dialog.file.fileName}” to…`}
          confirmLabel="Move here"
          start={folderId}
          onClose={() => setDialog(null)}
          onPick={(target) => {
            const f = dialog.file;
            setDialog(null);
            void fail(async () => {
              await gs(`/files/${f.id}`, { method: "PATCH", body: { folderId: target } });
              refresh();
            });
          }}
        />
      ) : null}
    </div>
  );
}
