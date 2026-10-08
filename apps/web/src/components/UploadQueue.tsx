"use client";

import { usePathname } from "next/navigation";
import { formatBytes, formatDuration } from "@/lib/format";
import { uploads, useUploads, type UploadItem } from "@/lib/upload/manager";
import { Badge, Button, ProgressBar } from "./ui";

const LABEL: Record<UploadItem["status"], string> = {
  queued: "Waiting",
  starting: "Starting",
  uploading: "Uploading",
  finishing: "Finishing",
  paused: "Paused",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

function Row({ u }: { u: UploadItem }) {
  const pct = u.size > 0 ? (u.bytesDone / u.size) * 100 : u.status === "done" ? 100 : 0;
  const left = u.speed > 0 ? (u.size - u.bytesDone) / u.speed : NaN;
  const active = ["starting", "uploading", "finishing"].includes(u.status);
  const tone = u.status === "done" ? "ok" : u.status === "failed" ? "bad" : u.status === "paused" ? "warn" : "blue";
  return (
    <li className="rounded-lg border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium" title={u.dirPath ? `${u.dirPath}/${u.name}` : u.name}>
            {u.dirPath ? `${u.dirPath}/` : ""}
            {u.name}
          </div>
          <div className="text-xs text-muted">
            {formatBytes(u.size)}
            {u.totalParts > 1 ? ` · part ${u.partsDone}/${u.totalParts}` : ""}
            {u.resumed ? " · continued from before" : ""}
          </div>
        </div>
        <Badge tone={tone}>{LABEL[u.status]}</Badge>
      </div>
      {u.status !== "queued" && u.status !== "cancelled" ? (
        <div className="mt-2">
          <ProgressBar value={pct} tone={u.status === "done" ? "ok" : u.status === "failed" ? "bad" : "brand"} />
          <div className="mt-1 flex justify-between text-xs text-muted">
            <span>
              {formatBytes(u.bytesDone)} of {formatBytes(u.size)} ({pct.toFixed(0)}%)
            </span>
            {u.status === "uploading" && u.speed > 0 ? (
              <span>
                {formatBytes(u.speed)}/s · {formatDuration(left)} left
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      {u.error ? <p className="mt-2 text-xs text-bad">{u.error}</p> : null}
      <div className="mt-2 flex gap-2">
        {active && u.status === "uploading" ? <Button onClick={() => uploads.pause(u.id)}>Pause</Button> : null}
        {u.status === "paused" ? <Button onClick={() => uploads.resume(u.id)}>Continue</Button> : null}
        {u.status === "failed" ? <Button onClick={() => uploads.resume(u.id)}>Try again</Button> : null}
        {!["done", "cancelled"].includes(u.status) ? (
          <Button onClick={() => confirm(`Cancel the upload of "${u.name}"?`) && uploads.cancel(u.id)}>Cancel</Button>
        ) : (
          <Button onClick={() => uploads.remove(u.id)}>Remove from list</Button>
        )}
      </div>
    </li>
  );
}

/** The upload list. `compact` = the small panel in the corner, shown on every page except the archive pages, which have their own list. */
export function UploadQueue({ compact = false, filter }: { compact?: boolean; filter?: (u: UploadItem) => boolean }) {
  const path = usePathname();
  const all = useUploads();
  const items = filter ? all.filter(filter) : all;

  if (compact) {
    if (path.startsWith("/archive")) return null;
    const live = items.filter((u) => !["done", "cancelled"].includes(u.status));
    if (live.length === 0) return null;
    return (
      <div className="fixed bottom-3 right-3 z-40 max-h-[60vh] w-80 max-w-[calc(100vw-1.5rem)] overflow-auto rounded-xl border bg-bg p-2 shadow-lg">
        <ul className="space-y-2">
          {live.map((u) => (
            <Row key={u.id} u={u} />
          ))}
        </ul>
      </div>
    );
  }

  if (items.length === 0) return null;
  const finished = items.some((u) => u.status === "done" || u.status === "cancelled");
  return (
    <div>
      <ul className="space-y-2">
        {items.map((u) => (
          <Row key={u.id} u={u} />
        ))}
      </ul>
      {finished ? (
        <div className="mt-3">
          <Button onClick={() => uploads.clearFinished()}>Clear finished</Button>
        </div>
      ) : null}
    </div>
  );
}
