import "server-only";

/** An error that maps to an HTTP status in the API responses. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (message: string) => new ApiError(404, message);
export const badRequest = (message: string) => new ApiError(400, message);
export const upstream = (message: string) => new ApiError(502, `OpenF1 unavailable: ${message}`);

// A finished race never changes, so successful responses can be kept by the
// CDN (Vercel's is cleared on every deployment) and for a day by browsers.
// Errors are never cached: the data may just not be published yet.
const CACHE = "public, max-age=86400, s-maxage=31536000";

/** Run a handler and turn its result or error into a JSON response. */
export async function respond(handler: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await handler(), { headers: { "Cache-Control": CACHE } });
  } catch (err) {
    if (err instanceof ApiError) return Response.json({ detail: err.message }, { status: err.status });
    console.error(err);
    return Response.json({ detail: "Internal error" }, { status: 500 });
  }
}

/** Parse a whole-number path segment. */
export function int(value: string, name: string, min = 0): number {
  if (!/^\d+$/.test(value) || Number(value) < min) throw badRequest(`${name} must be a whole number >= ${min}`);
  return Number(value);
}
