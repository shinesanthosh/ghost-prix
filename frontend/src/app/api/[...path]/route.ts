import type { NextRequest } from "next/server";

/**
 * Forwards /api/* to the backend, adding the API key on the server so the key
 * never reaches the browser. Configure BACKEND_URL and BACKEND_API_KEY in .env.local.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const backend = process.env.BACKEND_URL;
  const key = process.env.BACKEND_API_KEY;
  if (!backend || !key) {
    return Response.json(
      { detail: "BACKEND_URL and BACKEND_API_KEY must be set in frontend/.env.local" },
      { status: 500 },
    );
  }
  const { path } = await ctx.params;
  const target = `${backend.replace(/\/$/, "")}/api/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`;

  let upstream: Response;
  try {
    upstream = await fetch(target, { headers: { "X-API-Key": key }, cache: "no-store" });
  } catch {
    return Response.json({ detail: "Backend unreachable" }, { status: 502 });
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  });
}
