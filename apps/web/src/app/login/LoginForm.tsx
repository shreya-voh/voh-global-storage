"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, Card, Field, Input, Notice } from "@/components/ui";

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

function Inner({ azure, demo }: { azure: boolean; demo: boolean }) {
  const error = useSearchParams().get("error");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm space-y-4 p-6">
        <div>
          <h1 className="text-xl font-semibold">VOH Global Storage</h1>
          <p className="mt-1 text-sm text-muted">Private archive for finished projects. Sign in with your company Microsoft account.</p>
        </div>
        {error ? <Notice tone="bad">{MESSAGES[error] ?? "Sign-in failed. Please try again."}</Notice> : null}

        {azure ? (
          <Button variant="primary" className="w-full" onClick={() => signIn("azure-ad", { callbackUrl: "/" })}>
            Sign in with Microsoft
          </Button>
        ) : (
          <Notice tone="warn">Microsoft sign-in is not set up on this server yet (AZURE_AD_* values are missing).</Notice>
        )}

        {demo ? (
          <form
            className="space-y-3 border-t pt-4"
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
      </Card>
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
