"use client";

import Link from "next/link";
import { Card, ErrorBox, Notice, PageTitle, Spinner } from "@/components/ui";
import { formatBytes, formatUsd } from "@/lib/format";
import type { Summary } from "@/lib/types";
import { useApi } from "@/lib/useApi";

export default function SummaryPage() {
  const s = useApi<Summary>("/summary");
  if (s.loading) return <Spinner />;
  if (s.error || !s.data) return <ErrorBox message={s.error ?? "No data"} onRetry={s.reload} />;
  const d = s.data;
  const max = Math.max(1, ...d.perFolder.map((c) => Number(c.bytes)));

  return (
    <>
      <PageTitle title="Usage" sub={`Month: ${d.month}`} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><div className="text-xs uppercase text-muted">Files</div><div className="text-2xl font-semibold">{d.totals.files.toLocaleString()}</div></Card>
        <Card><div className="text-xs uppercase text-muted">Stored</div><div className="text-2xl font-semibold">{formatBytes(d.totals.bytes)}</div></Card>
        <Card><div className="text-xs uppercase text-muted">Downloads this month (everyone)</div><div className="text-2xl font-semibold">{d.downloadsThisMonth.everyone.count}</div><div className="text-xs text-muted">{formatBytes(d.downloadsThisMonth.everyone.bytes)} · about {formatUsd(d.downloadsThisMonth.everyone.estimatedUsd)}</div></Card>
        <Card><div className="text-xs uppercase text-muted">Your downloads</div><div className="text-2xl font-semibold">{d.downloadsThisMonth.me.count}</div><div className="text-xs text-muted">{formatBytes(d.downloadsThisMonth.me.bytes)} · about {formatUsd(d.downloadsThisMonth.me.estimatedUsd)}</div></Card>
      </div>

      <h2 className="mb-2 text-lg font-semibold">Biggest top-level folders</h2>
      <Card className="space-y-3">
        {d.perFolder.length === 0 ? <p className="text-sm text-muted">Nothing stored yet.</p> : d.perFolder.map((c) => (
          <div key={c.id}>
            <div className="flex justify-between text-sm"><Link href={`/folder/${c.id}`} className="hover:underline">{c.name}</Link><span className="text-muted">{c.files} files · {formatBytes(c.bytes)}</span></div>
            <div className="mt-1 h-2 rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${(Number(c.bytes) / max) * 100}%` }} /></div>
          </div>
        ))}
      </Card>
      <div className="mt-4"><Notice>{d.note}</Notice></div>
    </>
  );
}
