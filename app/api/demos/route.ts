import { getAvailableDemosSummary } from "@/lib/demos";

export const runtime = "nodejs";

export async function GET() {
  return Response.json({ demos: getAvailableDemosSummary() });
}
