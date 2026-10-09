"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Logo } from "@/components/Logo";
import { Button, Field, Input, Notice } from "@/components/ui";

const MESSAGES: Record<string, string> = {
  expired: "Your session ended. Please sign in again.",
  tenant: "This Microsoft account does not belong to the company.",
  domain: "This email address is not allowed.",
  blocked: "Your access is blocked. Please talk to the IT team.",
  incomplete: "Microsoft did not send all the details we need. Please try again.",
  unavailable: "The storage service is not available right now. Please try again in a few minutes.",
  OAuthSignin: "Sign-in could not start. Please try again.",
  OAuthCallback: "Sign-in could not finish. Please try again.",
  AccessDenied: "Sign-in was not allowed.",
};

const POINTS = [
  { title: "Private and encrypted", text: "Your files are kept in a private archive. Nothing is public." },
  { title: "Any size, any type", text: "Upload big videos and project folders. Uploads continue after a network break." },
  { title: "Folders like on your PC", text: "Name your folders as you like and keep them as deep as you need." },
];

function MicrosoftMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 21 21" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

function Inner({ azure, demo }: { azure: boolean; demo: boolean }) {
  const error = useSearchParams().get("error");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Left: brand and promises */}
      <section className="login-hero relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <Logo size={40} />
          <span className="text-lg font-semibold tracking-tight">VOH Global Storage</span>
        </div>

        <div className="max-w-lg">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">Your finished work, kept safe for good.</h1>
          <p className="mt-4 text-lg text-white/80">One private place for the whole team to archive projects, find them later, and download only when needed.</p>
          <ul className="mt-10 space-y-5">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-4">
                <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
                    <path d="m2.5 6.5 2.2 2.2L9.5 3.8" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <div>
                  <div className="font-medium">{p.title}</div>
                  <div className="text-sm text-white/70">{p.text}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-sm text-white/60">For people of the company only. Sign-in uses your company Microsoft account.</p>

        <div className="floaty pointer-events-none absolute -right-24 top-24 h-72 w-72 rounded-full bg-white/5 ring-1 ring-white/10" aria-hidden />
        <div className="pointer-events-none absolute -left-20 bottom-10 h-56 w-56 rounded-full bg-white/5 ring-1 ring-white/10" aria-hidden />
      </section>

      {/* Right: sign in */}
      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <Logo size={40} />
            <span className="text-lg font-semibold tracking-tight">VOH Global Storage</span>
          </div>

          <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-muted">Sign in with your company Microsoft account to continue.</p>

          <div className="mt-8 space-y-4">
            {error ? <Notice tone="bad">{MESSAGES[error] ?? "Sign-in failed. Please try again."}</Notice> : null}

            {azure ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void signIn("azure-ad", { callbackUrl: "/" });
                }}
                className="flex w-full items-center justify-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm font-medium shadow-sm transition hover:border-brand hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60"
              >
                <MicrosoftMark />
                {busy ? "Opening Microsoft…" : "Sign in with Microsoft"}
              </button>
            ) : (
              <Notice tone="warn">Microsoft sign-in is not set up on this server yet (AZURE_AD_* values are missing).</Notice>
            )}

            {demo ? (
              <form
                className="space-y-3 rounded-xl border border-dashed p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void signIn("demo", { email, name, callbackUrl: "/" });
                }}
              >
                <p className="text-xs text-warn">Developer laptop only. This box does not exist on a real server.</p>
                <Field label="Email">
                  <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
                </Field>
                <Field label="Name">
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Button className="w-full" type="submit">
                  Demo sign-in
                </Button>
              </form>
            ) : null}
          </div>

          <p className="mt-10 text-xs text-muted">
            Problems signing in? Open the address again in a fresh tab, or ask the IT team. Your files are never shown to people outside the company.
          </p>
        </div>
      </section>
    </div>
  );
}

export function LoginForm(props: { azure: boolean; demo: boolean }) {
  return (
    <Suspense>
      <Inner {...props} />
    </Suspense>
  );
}
