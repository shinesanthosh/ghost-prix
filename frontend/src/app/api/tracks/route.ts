import { TRACKS } from "@/server/tracks";

export async function GET() {
  return Response.json(Object.values(TRACKS));
}
