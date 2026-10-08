"use client";

import { Badge, Empty, ErrorBox, PageTitle, Pager, Spinner } from "@/components/ui";
import { formatBytes, formatDate, formatUsd } from "@/lib/format";
import type { DownloadDto } from "@/lib/types";
import { usePaged } from "@/lib/usePaged";
import Link from "next/link";

const TONE = { ESTIMATED: "gray", AWAITING_CONFIRM: "warn", URL_ISSUED: "ok", CANCELLED: "gray", EXPIRED: "gray", DENIED: "bad" } as const;
const LABEL = { ESTIMATED: "Estimated", AWAITING_CONFIRM: "Waiting for you", URL_ISSUED: "Link given", CANCELLED: "Cancelled", EXPIRED: "Expired", DENIED: "Denied" } as const;

export default function DownloadsPage() {
  const list = usePaged<DownloadDto>("/downloads?limit=50");
  return (
    <>
      <PageTitle title="My downloads" sub="Your download requests. Links are never saved; ask again for a new link." />
      {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : null}
      {list.loading && list.items.length === 0 ? <Spinner /> : list.items.length === 0 ? <Empty>You have not downloaded anything yet.</Empty> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted">
              <tr><th className="px-3 py-2">File</th><th className="px-3 py-2">When</th><th className="px-3 py-2 text-right">Size</th><th className="px-3 py-2 text-right">Est. cost</th><th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody>
              {list.items.map((d) => (
                <tr key={d.requestId} className="border-b last:border-0">
                  <td className="px-3 py-2"><Link className="text-brand hover:underline" href={`/files/${d.fileId}`}>{d.fileName}</Link></td>
                  <td className="px-3 py-2">{formatDate(d.createdAt, true)}</td>
                  <td className="px-3 py-2 text-right">{formatBytes(d.sizeBytes)}</td>
                  <td className="px-3 py-2 text-right">{formatUsd(d.estimate.totalUsd)}</td>
                  <td className="px-3 py-2"><Badge tone={TONE[d.status]}>{LABEL[d.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager hasMore={list.hasMore} loading={list.loading} onMore={list.more} />
    </>
  );
}
