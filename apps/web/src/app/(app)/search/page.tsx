"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { FileTable } from "@/components/FileTable";
import { ErrorBox, Field, Input, PageTitle, Pager, Select, Spinner } from "@/components/ui";
import { query } from "@/lib/api";
import { KIND_LABEL } from "@/lib/format";
import type { FileRow } from "@/lib/types";
import { usePaged } from "@/lib/usePaged";

function Inner() {
  const initial = useSearchParams().get("q") ?? "";
  const [text, setText] = useState(initial);
  const [q, setQ] = useState(initial.trim());
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("-date");

  // Wait a moment after typing before asking the server.
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  const files = usePaged<FileRow>(`/files${query({ q, kind, sort, limit: 50 })}`);

  return (
    <>
      <PageTitle title="Search" sub="Search all folders by file name or tag." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Name or tag">
          <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="for example: keynote" />
        </Field>
        <Field label="File type">
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All</option>
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label="Sort by">
          <Select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="-date">Newest first</option>
            <option value="date">Oldest first</option>
            <option value="name">Name A–Z</option>
            <option value="-name">Name Z–A</option>
            <option value="-size">Biggest first</option>
            <option value="size">Smallest first</option>
          </Select>
        </Field>
      </div>

      {files.error ? <ErrorBox message={files.error} onRetry={files.reload} /> : null}
      {files.loading && files.items.length === 0 ? <Spinner text="Searching…" /> : <FileTable files={files.items} />}
      <Pager hasMore={files.hasMore} loading={files.loading} onMore={files.more} />
    </>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
