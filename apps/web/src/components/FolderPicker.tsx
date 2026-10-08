"use client";

import { useState } from "react";
import type { Crumb, Folder, FolderDetail, Page } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { Button, ErrorBox, Modal, Spinner } from "./ui";

/**
 * Choose a folder by clicking through the tree, like a "Save as" window.
 * `hide` is a folder that cannot be chosen (and is not shown): used when moving a folder, so it cannot go into itself.
 */
export function FolderPicker({
  title,
  confirmLabel = "Choose this folder",
  start = null,
  hide,
  onPick,
  onClose,
}: {
  title: string;
  confirmLabel?: string;
  start?: string | null;
  hide?: string;
  onPick: (folderId: string | null, path: Crumb[]) => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState<string | null>(start);
  const here = useApi<FolderDetail>(at ? `/folders/${at}` : null);
  const list = useApi<Page<Folder>>(`/folders?parentId=${at ?? "root"}&limit=100`);
  const path = at ? here.data?.path ?? [] : [];

  return (
    <Modal title={title} onClose={onClose}>
      <div className="mb-2 flex flex-wrap items-center gap-1 text-sm">
        <button className="text-brand hover:underline" onClick={() => setAt(null)}>
          All files
        </button>
        {path.map((c) => (
          <span key={c.id} className="flex items-center gap-1">
            <span className="text-muted">/</span>
            <button className="text-brand hover:underline" onClick={() => setAt(c.id)}>
              {c.name}
            </button>
          </span>
        ))}
      </div>

      <div className="h-64 overflow-auto rounded-lg border">
        {list.loading ? (
          <Spinner />
        ) : list.error ? (
          <ErrorBox message={list.error} onRetry={list.reload} />
        ) : (
          <ul>
            {(list.data?.items ?? [])
              .filter((f) => f.id !== hide)
              .map((f) => (
                <li key={f.id}>
                  <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-line/40" onClick={() => setAt(f.id)}>
                    <span aria-hidden>📁</span>
                    <span className="truncate">{f.name}</span>
                  </button>
                </li>
              ))}
            {(list.data?.items ?? []).filter((f) => f.id !== hide).length === 0 ? <li className="px-3 py-6 text-center text-sm text-muted">No folders here.</li> : null}
          </ul>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <Button variant="primary" onClick={() => onPick(at, path)}>
          {confirmLabel}
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}
