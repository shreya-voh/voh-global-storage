"use client";

import { Badge, Empty, ErrorBox, PageTitle, Pager, Spinner } from "@/components/ui";
import { formatDate } from "@/lib/format";
import type { ActivityRow } from "@/lib/types";
import { usePaged } from "@/lib/usePaged";

const WORDS: Record<string, string> = {
  FILE_UPLOADED: "Uploaded a file",
  FILE_DELETED: "Deleted a file",
  FILE_RESTORED: "Restored a file",
  FILE_UPDATED: "Changed file details",
  FOLDER_DELETED: "Deleted a folder (and everything inside it)",
  DOWNLOAD_URL_ISSUED: "Got a download link",
  CLIENT_CREATED: "Created a client",
  PROJECT_CREATED: "Created a project",
  ARCHIVE_JOB_CREATED: "Started an archive",
  ARCHIVE_CLEANUP_CONFIRMED: "Confirmed an archive",
};

export default function ActivityPage() {
  const list = usePaged<ActivityRow>("/me/activity?limit=50");
  return (
    <>
      <PageTitle title="My activity" sub="What you did in this system. Only you can see this list." />
      {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : null}
      {list.loading && list.items.length === 0 ? <Spinner /> : list.items.length === 0 ? <Empty>Nothing yet.</Empty> : (
        <ul className="divide-y rounded-xl border bg-card">
          {list.items.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div>
                <div>{WORDS[a.action] ?? a.action.toLowerCase().replace(/_/g, " ")}</div>
                <div className="text-xs text-muted">{formatDate(a.occurredAt, true)}</div>
              </div>
              {a.result !== "SUCCESS" ? <Badge tone="bad">{a.result.toLowerCase()}</Badge> : null}
            </li>
          ))}
        </ul>
      )}
      <Pager hasMore={list.hasMore} loading={list.loading} onMore={list.more} />
    </>
  );
}
