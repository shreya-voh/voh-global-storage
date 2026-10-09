import type { NextAuthOptions } from "next-auth";
import AzureADProvider from "next-auth/providers/azure-ad";
import CredentialsProvider from "next-auth/providers/credentials";

/**
 * Sign-in = the company Microsoft account (technical document, Section 16).
 *  1. Microsoft proves who the person is.
 *  2. THIS server (never the browser) asks the API for a session token, with the internal secret.
 *     The API checks the company tenant and email domain, creates the user at first sign-in, and refuses blocked users.
 *  3. The API token is kept inside the encrypted NextAuth cookie. The browser's JavaScript cannot read it.
 * There are no roles, no passwords and no MFA step in this application.
 */

const API_URL = process.env.API_URL ?? "http://localhost:4005";

export const AZURE_CONFIGURED = Boolean(process.env.AZURE_AD_CLIENT_ID && process.env.AZURE_AD_CLIENT_SECRET && process.env.AZURE_AD_TENANT_ID);

/**
 * A fake "Microsoft" sign-in for looking at the screens on a developer laptop. It is OFF unless
 * GS_DEMO_SIGN_IN=true, and it is impossible in a production build, so it can never open a real server.
 */
export const DEMO_ENABLED = process.env.NODE_ENV !== "production" && process.env.GS_DEMO_SIGN_IN === "true";

interface ApiSession {
  token: string;
  expiresAt: string;
  user: { id: string };
}

/** Maps the API's refusal to a short code the login page can explain. */
function reasonOf(message: string): string {
  if (/does not belong to the company/i.test(message)) return "tenant";
  if (/email address is not allowed/i.test(message)) return "domain";
  if (/blocked/i.test(message)) return "blocked";
  return "unavailable";
}

async function createApiSession(p: { email: string; name: string; oid: string; tenantId: string }): Promise<{ ok: true; value: ApiSession } | { ok: false; reason: string }> {
  const secret = (process.env.VOH_INTERNAL_SECRETS ?? "").split(",")[0]?.trim();
  if (!secret) return { ok: false, reason: "unavailable" };
  try {
    const res = await fetch(`${API_URL}/internal/v1/auth/session`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": secret },
      body: JSON.stringify(p),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as { data?: ApiSession; error?: { message?: string } };
    if (res.ok && json.data) return { ok: true, value: json.data };
    return { ok: false, reason: reasonOf(json.error?.message ?? "") };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

type GsUser = { gs?: ApiSession };

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },

  providers: [
    ...(AZURE_CONFIGURED
      ? [
          AzureADProvider({
            clientId: process.env.AZURE_AD_CLIENT_ID!,
            clientSecret: process.env.AZURE_AD_CLIENT_SECRET!,
            // Our own tenant, never "common": a personal Microsoft account cannot even start the sign-in.
            tenantId: process.env.AZURE_AD_TENANT_ID!,
          }),
        ]
      : []),
    ...(DEMO_ENABLED
      ? [
          CredentialsProvider({
            id: "demo",
            name: "Demo sign-in (developer laptop only)",
            credentials: { email: { label: "Email", type: "text" }, name: { label: "Name", type: "text" } },
            async authorize(c) {
              const email = c?.email?.trim().toLowerCase();
              if (!email) return null;
              return { id: email, email, name: c?.name?.trim() || email };
            },
          }),
        ]
      : []),
  ],

  callbacks: {
    async signIn({ user, account, profile }) {
      const claims = (profile ?? {}) as { email?: string; preferred_username?: string; oid?: string; tid?: string; name?: string };
      const email = (user.email ?? claims.email ?? claims.preferred_username ?? "").trim().toLowerCase();
      const demo = account?.provider === "demo";
      const oid = claims.oid ?? (demo ? `demo-${email}` : "");
      const tenantId = claims.tid ?? (demo ? (process.env.AZURE_AD_TENANT_ID ?? "") : "");
      if (!email || !oid || !tenantId) return "/login?error=incomplete";

      const result = await createApiSession({ email, name: user.name ?? claims.name ?? email, oid, tenantId });
      if (!result.ok) return `/login?error=${result.reason}`;
      (user as GsUser).gs = result.value;
      return true;
    },

    async jwt({ token, user }) {
      // Microsoft's provider downloads the profile photo as a big base64 text. We never show it, and in the
      // login cookie it can grow so large that nginx refuses the response ("upstream sent too big header").
      delete token.picture;
      const gs = (user as GsUser | undefined)?.gs;
      if (gs) {
        token.apiToken = gs.token;
        token.apiExpires = new Date(gs.expiresAt).getTime();
        token.userId = gs.user.id;
      }
      return token;
    },

    async session({ session, token }) {
      // Only harmless facts go to the browser. Never the API token.
      session.user = { ...session.user, id: token.userId ?? "" };
      return session;
    },
  },
};
