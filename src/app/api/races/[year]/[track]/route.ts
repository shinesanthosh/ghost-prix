import type { NextRequest } from "next/server";
import { int, respond } from "@/server/errors";
import { races, sessionKind } from "@/server/race";

export const maxDuration = 60;

export async function GET(req: NextRequest, ctx: RouteContext<"/api/races/[year]/[track]">) {
  return respond(async () => {
    const { year, track } = await ctx.params;
    return races.race(int(year, "year"), track, sessionKind(req.nextUrl.searchParams.get("session")));
  });
}
