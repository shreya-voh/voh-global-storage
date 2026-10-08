"use client";

import Link from "next/link";
import { KIND_LABEL, formatBytes, formatDate } from "@/lib/format";
import type { FileRow } from "@/lib/types";
import { Badge, Empty } from "./ui";

/** Search results: each file with the folder it lives in. */
export function FileTable({ files }: { files: FileRow[] }) {
  if (files.length === 0) return <Empty>No files found.</Empty>;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-left text-sm">
        <thead className="border-b text-xs uppercase text-muted">
          <tr>
            <th className="px-3 py-2">Name</th>
            <th className="px-3 py-2">Folder</th>
            <th className="px-3 py-2">Type</th>
            <th className="px-3 py-2 text-right">Size</th>
            <th className="px-3 py-2">Uploaded</th>
            <th className="px-3 py-2">By</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.id} className="border-b last:border-0 hover:bg-line/30">
              <td className="max-w-md px-3 py-2">
                <Link href={`/files/${f.id}`} className="break-words font-medium text-brand hover:underline">
                  {f.fileName}
                </Link>
                {f.status !== "ACTIVE" ? <div><Badge tone={f.status === "DELETED" ? "bad" : "warn"}>{f.status.toLowerCase()}</Badge></div> : null}
              </td>
              <td className="px-3 py-2">
                {f.path.length === 0 ? (
                  <Link href="/" className="text-muted hover:underline">All files</Link>
                ) : (
                  <Link href={`/folder/${f.folderId}`} className="hover:underline">{f.path.map((c) => c.name).join(" / ")}</Link>
                )}
              </td>
              <td className="px-3 py-2">{KIND_LABEL[f.kind]}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatBytes(f.sizeBytes)}</td>
              <td className="px-3 py-2">{formatDate(f.uploadedAt)}</td>
              <td className="px-3 py-2">{f.uploadedBy.displayName}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
