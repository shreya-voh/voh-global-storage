import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: { id: string; name?: string | null; email?: string | null };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** The API session token. It stays on the server: it is never given to the browser's JavaScript. */
    apiToken?: string;
    /** When that token stops working (milliseconds since 1970). */
    apiExpires?: number;
    userId?: string;
  }
}
