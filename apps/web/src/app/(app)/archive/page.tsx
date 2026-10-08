"use client";

import Link from "next/link";
import { Badge, Empty, ErrorBox, PageTitle, Pager, Spinner } from "@/components/ui";
import { JOB_LABEL, JOB_TONE } from "@/lib/archive/labels";
import { formatBytes, formatDate } from "@/lib/format";
import type { ArchiveJob } from "@/lib/types";
import { usePaged } from "@/lib/usePaged";


export default function ArchiveList() {
  const jobs = usePaged<ArchiveJob>("/archive-jobs?limit=30");
  return (
    <>
      <PageTitle
        title="Archive a folder"
        sub="Upload a finished folder from your computer (for example from your synced SharePoint folder). Its structure is kept. Every file is checked after upload."
        right={<Link href="/archive/new" className="rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-brand-ink">Archive a folder</Link>}
      />
      {jobs.error ? <ErrorBox message={jobs.error} onRetry={jobs.reload} /> : null}
      {jobs.loading && jobs.items.length === 0 ? <Spinner /> : jobs.items.length === 0 ? <Empty>No archive jobs yet.</Empty> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted">
              <tr><th className="px-3 py-2">Archived to</th><th className="px-3 py-2">From your folder</th><th className="px-3 py-2">Files</th><th className="px-3 py-2 text-right">Size</th><th className="px-3 py-2">Started</th><th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody>
              {jobs.items.map((j) => (
                <tr key={j.id} className="border-b last:border-0 hover:bg-line/30">
                  <td className="px-3 py-2"><Link className="font-medium text-brand hover:underline" href={`/archive/${j.id}`}>{j.folder.path}</Link></td>
                  <td className="px-3 py-2">{j.localFolderName}</td>
                  <td className="px-3 py-2">{j.verifiedItems}/{j.totalItems}</td>
                  <td className="px-3 py-2 text-right">{formatBytes(j.totalBytes)}</td>
                  <td className="px-3 py-2">{formatDate(j.createdAt)} · {j.startedBy.displayName}</td>
                  <td className="px-3 py-2"><Badge tone={JOB_TONE[j.status]}>{JOB_LABEL[j.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager hasMore={jobs.hasMore} loading={jobs.loading} onMore={jobs.more} />
    </>
  );
}
