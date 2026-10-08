import { withAuth } from "next-auth/middleware";

/**
 * Every page needs a signed-in user, except the login page and the auth endpoints.
 * /api/gs (the proxy) is left out on purpose: it answers 401 as JSON instead of redirecting to a page.
 */
export default withAuth({ pages: { signIn: "/login" } });

export const config = {
  matcher: ["/((?!login|api/auth|api/gs|_next/static|_next/image|favicon.ico).*)"],
};
