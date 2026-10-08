"use client";

import { useState } from "react";
import { errorText } from "@/lib/api";
import { Button, Input, Modal, Notice } from "./ui";

/** Asks for a name (a new folder, a rename). Shows the server's message when the name is refused. */
export function NameDialog({
  title,
  initial = "",
  confirmLabel = "Save",
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  confirmLabel?: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (x) {
      setErr(errorText(x));
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={255} onFocus={(e) => e.target.select()} />
        {err ? <Notice tone="bad">{err}</Notice> : null}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={busy || name.trim() === ""}>
            {busy ? "Saving…" : confirmLabel}
          </Button>
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
