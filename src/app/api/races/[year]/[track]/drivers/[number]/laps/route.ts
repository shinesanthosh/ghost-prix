import type { NextRequest } from "next/server";
import { int, respond } from "@/server/errors";
import { races, sessionKind } from "@/server/race";

export const maxDuration = 60;

export async function GET(req: NextRequest, ctx: RouteContext<"/api/races/[year]/[track]/drivers/[number]/laps">) {
  return respond(async () => {
    const { year, track, number } = await ctx.params;
    return races.laps(
      int(year, "year"),
      track,
      int(number, "driver number"),
      sessionKind(req.nextUrl.searchParams.get("session")),
    );
  });
}
