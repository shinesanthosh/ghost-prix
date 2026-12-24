import type { NextRequest } from "next/server";
import { int, respond } from "@/server/errors";
import { races } from "@/server/race";

export const maxDuration = 60;

export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/api/races/[year]/[track]/drivers/[number]/laps/[lap]">,
) {
  return respond(async () => {
    const { year, track, number, lap } = await ctx.params;
    return races.lap(int(year, "year"), track, int(number, "driver number"), int(lap, "lap", 1));
  });
}
