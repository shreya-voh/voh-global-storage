import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

/**
 * The only door from the browser to the API.
 * The browser calls  /api/gs/files?limit=5  ->  this route adds the secret session token and calls
 * <API_URL>/api/v1/files?limit=5. The token is read from the encrypted cookie on the SERVER, so the
 * browser's JavaScript never sees it. Large files never come here: they go straight to S3.
 */
export const dynamic = "force-dynamic";

const API_URL = process.env.API_URL ?? "http://localhost:4005";

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<NextResponse> {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token?.apiToken || (token.apiExpires ?? 0) < Date.now()) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Please sign in again", requestId: null } }, { status: 401 });
  }

  const { path } = await ctx.params;
  const url = `${API_URL}/api/v1/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const hasBody = !["GET", "HEAD", "DELETE"].includes(req.method);

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: req.method,
      headers: {
        authorization: `Bearer ${token.apiToken}`,
        "content-type": req.headers.get("content-type") ?? "application/json",
        "user-agent": req.headers.get("user-agent") ?? "",
        "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
      },
      body: hasBody ? await req.text() : undefined,
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ error: { code: "API_DOWN", message: "The storage service is not reachable right now", requestId: null } }, { status: 502 });
  }

  const headers = new Headers();
  for (const h of ["content-type", "content-disposition", "x-request-id"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new NextResponse(await upstream.text(), { status: upstream.status, headers });
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
