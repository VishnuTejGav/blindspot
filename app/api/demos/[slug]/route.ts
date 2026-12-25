import { loadSavedDemo } from "@/lib/demos";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const demo = loadSavedDemo(slug);
  if (!demo) {
    return Response.json({ error: "Saved demonstration not found." }, { status: 404 });
  }
  return Response.json(demo);
}
