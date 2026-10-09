"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { useState } from "react";
import { formatBytes } from "@/lib/format";
import { useUploads } from "@/lib/upload/manager";
import { Logo } from "./Logo";
import { Button } from "./ui";
import { UploadQueue } from "./UploadQueue";

const NAV = [
  { href: "/", label: "Files" },
  { href: "/search", label: "Search" },
  { href: "/archive", label: "Archive a folder" },
  { href: "/downloads", label: "My downloads" },
  { href: "/activity", label: "My activity" },
  { href: "/summary", label: "Usage" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { data: session } = useSession();
  const uploads = useUploads();
  const [open, setOpen] = useState(false);

  const running = uploads.filter((u) => ["queued", "starting", "uploading", "finishing"].includes(u.status));
  const speed = running.reduce((s, u) => s + u.speed, 0);

  return (
    <div className="min-h-screen md:flex">
      <aside className={clsx("border-b bg-card md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-b-0 md:border-r", open ? "block" : "hidden md:block")}>
        <div className="flex items-center gap-3 p-4 text-lg font-semibold"><Logo size={32} />VOH Global Storage</div>
        <nav className="flex flex-col gap-1 px-2">
          {NAV.map((n) => {
            const active = n.href === "/" ? path === "/" || path.startsWith("/folder") || path.startsWith("/files") : path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className={clsx("rounded-lg px-3 py-2 text-sm", active ? "bg-brand/15 font-medium text-brand" : "hover:bg-line/50")}>
                {n.label}
                {n.href === "/" && running.length > 0 ? <span className="ml-2 rounded-full bg-brand px-1.5 text-xs text-brand-ink">{running.length}</span> : null}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6 border-t p-4 text-sm">
          <div className="truncate font-medium">{session?.user?.name ?? "…"}</div>
          <div className="truncate text-xs text-muted">{session?.user?.email}</div>
          <Button className="mt-3 w-full" onClick={() => signOut({ callbackUrl: "/login" })}>
            Sign out
          </Button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between border-b bg-card px-4 py-2 md:hidden">
          <span className="font-semibold">VOH Global Storage</span>
          <Button onClick={() => setOpen((o) => !o)}>Menu</Button>
        </div>
        {running.length > 0 && !path.startsWith("/archive") ? (
          <div className="bg-brand px-4 py-2 text-center text-sm text-brand-ink">
            Uploading {running.length} file{running.length > 1 ? "s" : ""} {speed > 0 ? `· ${formatBytes(speed)}/s` : ""} — do not close this tab
          </div>
        ) : null}
        <main className="mx-auto max-w-6xl p-4 md:p-8">{children}</main>
        <UploadQueue compact />
      </div>
    </div>
  );
}
