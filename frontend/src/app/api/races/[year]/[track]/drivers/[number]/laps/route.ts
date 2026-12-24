import type { NextRequest } from "next/server";
import { int, respond } from "@/server/errors";
import { races } from "@/server/race";

export const maxDuration = 60;

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/races/[year]/[track]/drivers/[number]/laps">) {
  return respond(async () => {
    const { year, track, number } = await ctx.params;
    return races.laps(int(year, "year"), track, int(number, "driver number"));
  });
}
