"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { DownloadDialog } from "@/components/DownloadDialog";
import { FolderPicker } from "@/components/FolderPicker";
import { NameDialog } from "@/components/NameDialog";
import { Badge, Button, Card, ErrorBox, Field, Input, Notice, PageTitle, Select, Spinner } from "@/components/ui";
import { errorText, gs } from "@/lib/api";
import { KIND_LABEL, formatBytes, formatDate } from "@/lib/format";
import type { FileRow, Me } from "@/lib/types";
import { useApi } from "@/lib/useApi";

export default function FilePage({ params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = use(params);
  const { data: session } = useSession();
  const file = useApi<FileRow>(`/files/${fileId}`);
  const f = file.data;
  const mine = Boolean(f && (session?.user as { id?: string } | undefined)?.id === f.uploadedById);
  // The uploader or the founder may delete and restore. Rename and move stay with the uploader.
  const founder = useApi<Me>("/me").data?.isFounder ?? false;
  const canDelete = mine || founder;

  const [download, setDownload] = useState(false);
  const [dialog, setDialog] = useState<"rename" | "move" | null>(null);
  const [tags, setTags] = useState("");
  const [description, setDescription] = useState("");
  const [sensitivity, setSensitivity] = useState<FileRow["sensitivity"]>("NORMAL");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  useEffect(() => {
    if (!f) return;
    setTags(f.tags.join(", "));
    setDescription(f.description ?? "");
    setSensitivity(f.sensitivity);
  }, [f]);

  async function patch(body: object, done = "Saved.") {
    setSaving(true);
    setMsg(null);
    try {
      file.setData(await gs<FileRow>(`/files/${fileId}`, { method: "PATCH", body }));
      setMsg({ tone: "ok", text: done });
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!f || !confirm(`Delete "${f.fileName}"?\n\nIt is hidden from everyone. You can bring it back for a limited time.`)) return;
    try {
      await gs(`/files/${fileId}`, { method: "DELETE" });
      file.reload();
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    }
  }

  async function restore() {
    try {
      file.setData(await gs<FileRow>(`/files/${fileId}/restore`, { method: "POST", body: {} }));
    } catch (e) {
      setMsg({ tone: "bad", text: errorText(e) });
    }
  }

  if (file.loading && !f) return <Spinner />;
  if (file.error || !f) return <ErrorBox message={file.error ?? "File not found"} onRetry={file.reload} />;

  return (
    <>
      <p className="mb-2 flex flex-wrap gap-1 text-sm text-muted">
        <Link href="/" className="hover:underline">All files</Link>
        {f.path.map((c) => (
          <span key={c.id}>/ <Link href={`/folder/${c.id}`} className="hover:underline">{c.name}</Link></span>
        ))}
      </p>
      <PageTitle
        title={f.fileName}
        sub={`${KIND_LABEL[f.kind]} · ${formatBytes(f.sizeBytes)}`}
        right={f.status === "ACTIVE" ? <Button variant="primary" onClick={() => setDownload(true)}>Download</Button> : <Badge tone="bad">{f.status.toLowerCase()}</Badge>}
      />

      {f.status === "DELETED" ? (
        <div className="mb-4">
          <Notice tone="warn">
            This file was deleted {formatDate(f.deletedAt, true)}. {canDelete ? <button className="underline" onClick={restore}>Restore it</button> : "Only the person who uploaded it (or the founder) can restore it."}
          </Notice>
        </div>
      ) : null}
      {msg ? <div className="mb-4"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-1 text-sm">
          <div><span className="text-muted">Uploaded by:</span> {f.uploadedBy.displayName}</div>
          <div><span className="text-muted">Uploaded:</span> {formatDate(f.uploadedAt, true)}</div>
          <div><span className="text-muted">Type:</span> {f.contentType}</div>
          <div><span className="text-muted">Storage:</span> Archive (Glacier Instant Retrieval)</div>
          {canDelete && f.status === "ACTIVE" ? (
            <div className="flex gap-2 pt-3">
              {mine ? <Button onClick={() => setDialog("rename")}>Rename</Button> : null}
              {mine ? <Button onClick={() => setDialog("move")}>Move</Button> : null}
              <Button variant="danger" onClick={remove}>Delete</Button>
            </div>
          ) : null}
        </Card>

        <Card className="space-y-3">
          <h2 className="font-medium">Details</h2>
          <Field label="Tags" hint="Separate with commas. Anyone can add tags.">
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
          <Field label="Description">
            <Input value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Contains personal data?">
            <Select value={sensitivity} onChange={(e) => setSensitivity(e.target.value as FileRow["sensitivity"])}>
              <option value="NORMAL">No</option>
              <option value="CONTAINS_PERSONAL_DATA">Yes</option>
            </Select>
          </Field>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => patch({ tags: tags.split(",").map((t) => t.trim()).filter(Boolean), description: description.trim() || null, sensitivity })}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </Card>
      </div>

      {download ? <DownloadDialog file={f} onClose={() => setDownload(false)} /> : null}
      {dialog === "rename" ? (
        <NameDialog title="Rename file" initial={f.fileName} onClose={() => setDialog(null)} onSubmit={async (fileName) => { file.setData(await gs<FileRow>(`/files/${fileId}`, { method: "PATCH", body: { fileName } })); }} />
      ) : null}
      {dialog === "move" ? (
        <FolderPicker
          title="Move file to…"
          confirmLabel="Move here"
          start={f.folderId}
          onClose={() => setDialog(null)}
          onPick={(folderId) => {
            setDialog(null);
            void patch({ folderId }, "Moved.");
          }}
        />
      ) : null}
    </>
  );
}
