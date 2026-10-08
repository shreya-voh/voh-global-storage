"use client";

import clsx from "clsx";
import { useEffect } from "react";

export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx("rounded-xl border bg-card p-4", className)} {...p} />;
}

export function PageTitle({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {sub ? <p className="mt-1 text-sm text-muted">{sub}</p> : null}
      </div>
      {right}
    </div>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "plain" | "danger" };
export function Button({ variant = "plain", className, ...p }: BtnProps) {
  return (
    <button
      className={clsx(
        "rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-brand text-brand-ink hover:opacity-90",
        variant === "plain" && "border bg-card hover:bg-line/40",
        variant === "danger" && "bg-bad text-white hover:opacity-90",
        className
      )}
      {...p}
    />
  );
}

export function Input({ className, ...p }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={clsx("w-full rounded-lg border bg-card px-3 py-2 text-sm outline-none focus:border-brand", className)} {...p} />;
}

export function Select({ className, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={clsx("w-full rounded-lg border bg-card px-3 py-2 text-sm outline-none focus:border-brand", className)} {...p} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "ok"; children: React.ReactNode }) {
  return (
    <div
      className={clsx(
        "rounded-lg border px-3 py-2 text-sm",
        tone === "info" && "border-brand/40 bg-brand/10",
        tone === "warn" && "border-warn/50 bg-warn/10",
        tone === "bad" && "border-bad/50 bg-bad/10",
        tone === "ok" && "border-ok/50 bg-ok/10"
      )}
    >
      {children}
    </div>
  );
}

export function Badge({ tone = "gray", children }: { tone?: "gray" | "ok" | "warn" | "bad" | "blue"; children: React.ReactNode }) {
  return (
    <span
      className={clsx(
        "inline-block rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "gray" && "bg-line text-muted",
        tone === "ok" && "bg-ok/15 text-ok",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "bad" && "bg-bad/15 text-bad",
        tone === "blue" && "bg-brand/15 text-brand"
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ text = "Loading…" }: { text?: string }) {
  return <p className="py-6 text-center text-sm text-muted">{text}</p>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted">{children}</p>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Notice tone="bad">
      {message}
      {onRetry ? (
        <button className="ml-3 underline" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </Notice>
  );
}

export function ProgressBar({ value, tone = "brand" }: { value: number; tone?: "brand" | "ok" | "bad" }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-line">
      <div className={clsx("h-full transition-all", tone === "brand" && "bg-brand", tone === "ok" && "bg-ok", tone === "bad" && "bg-bad")} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button aria-label="Close" className="text-muted hover:text-ink" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Pager({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="mt-3 text-center">
      <Button onClick={onMore} disabled={loading}>
        {loading ? "Loading…" : "Show more"}
      </Button>
    </div>
  );
}
